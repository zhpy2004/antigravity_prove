import * as fs from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { normalizeCwd } from '../../shared/paths'
import type { WorktreeRecord } from '../../shared/git-types'
import { defaultBranch } from './repo-info'
import { GitError, runGit, runGitWrite, validateBranch } from './run-git'

/**
 * Deletion primitives. Rule one: never follow a link. On Windows a worktree can hold NTFS
 * junctions (node_modules pointing at the main checkout); recursing into one would delete the
 * target's contents. Node reports junctions as symbolic links, so `lstat` tells them apart.
 */

const BUSY = new Set(['EBUSY', 'EPERM', 'ENOTEMPTY', 'EACCES'])
const code = (e: unknown): string | undefined => (e as NodeJS.ErrnoException | undefined)?.code

type FsLike = Pick<typeof fs, 'lstat' | 'readdir' | 'unlink' | 'rmdir'>

async function removeLink(p: string, f: FsLike): Promise<void> {
  try {
    await f.unlink(p)
  } catch (e) {
    if (code(e) === 'ENOENT') return
    // Directory junctions may refuse unlink; rmdir on a link never touches the target.
    try {
      await f.rmdir(p)
    } catch (e2) {
      if (code(e2) !== 'ENOENT') throw e2
    }
  }
}

async function unlinkFile(p: string, f: FsLike): Promise<void> {
  try {
    await f.unlink(p)
  } catch (e) {
    if (code(e) === 'ENOENT') return
    if (code(e) !== 'EPERM' && code(e) !== 'EACCES') throw e
    // A read-only file: clear the attribute once and retry.
    await fs.chmod(p, 0o666)
    await f.unlink(p)
  }
}

type Stat = Awaited<ReturnType<FsLike['lstat']>>
const sameDir = (a: Stat, b: Stat): boolean =>
  b.isDirectory() && !b.isSymbolicLink() && a.ino === b.ino && a.dev === b.dev

/**
 * Removes `dir`. A symlink/junction (at any depth, including `dir` itself) is removed as a link
 * only. A directory is re-checked after it is listed and before it is removed; if it was swapped
 * for something else meanwhile the walk stops with EBUSY (reported as 'busy').
 */
export async function removeTreeNoFollow(dir: string, f: FsLike = fs): Promise<void> {
  let st
  try {
    st = await f.lstat(dir)
  } catch (e) {
    if (code(e) === 'ENOENT') return
    throw e
  }
  if (st.isSymbolicLink()) return removeLink(dir, f)
  if (!st.isDirectory()) return unlinkFile(dir, f)
  const swapped = (): Error =>
    Object.assign(new Error(`${dir} changed while it was being removed`), { code: 'EBUSY' })
  const recheck = async (): Promise<void> => {
    let now
    try {
      now = await f.lstat(dir)
    } catch (e) {
      if (code(e) === 'ENOENT') throw swapped()
      throw e
    }
    if (!sameDir(st, now)) throw swapped()
  }
  const names = await f.readdir(dir)
  await recheck()
  for (const name of names) await removeTreeNoFollow(resolve(dir, name), f)
  await recheck()
  try {
    await f.rmdir(dir)
  } catch (e) {
    if (code(e) !== 'ENOENT') throw e
  }
}

export const pathKey = (p: string): string => normalizeCwd(resolve(p)).toLowerCase()
const key = pathKey

/** True when `child` is strictly inside `parent` (lexically, after resolving `..`). */
export function strictlyInside(child: string, parent: string): boolean {
  const c = key(child)
  const p = key(parent)
  const prefix = p.endsWith(sep) ? p : p + sep
  return c !== p && c.startsWith(prefix)
}

async function listWorktreePaths(repoRoot: string): Promise<string[] | null> {
  try {
    const out = await runGit(repoRoot, ['worktree', 'list', '--porcelain'])
    return out
      .split(/\r?\n/)
      .filter((l) => l.startsWith('worktree '))
      .map((l) => l.slice('worktree '.length))
  } catch {
    return null
  }
}

function hooksOff(dir: string | undefined): { config?: Record<string, string> } {
  return dir ? { config: { 'core.hooksPath': dir } } : {}
}

export type RemoveWorktreeOptions = {
  /** Directories a worktree may live under: `<repo>/.agy/worktrees` and the configured custom root. */
  allowedRoots: string[]
  /** Empty directory used as `core.hooksPath` so no repo hook runs during the git writes. */
  emptyHooksDir?: string
  /** Test seam for the filesystem step. */
  removeTree?: (dir: string) => Promise<void>
}

/**
 * Removes the worktree directory of an app-created record, then git's registration of it.
 * `busy`: something holds files; nothing was recorded as removed, retry later.
 * `nested`: another worktree lives inside this one; it is left untouched.
 */
export async function removeWorktree(
  rec: WorktreeRecord,
  opts: RemoveWorktreeOptions
): Promise<'removed' | 'busy' | 'nested'> {
  const path = resolve(rec.path)
  const denied = (why: string): GitError =>
    new GitError('denied', `refusing to remove ${path}: ${why}`)

  // A filesystem root (E:\) is never an acceptable worktree root.
  const roots = opts.allowedRoots.filter((r) => dirname(resolve(r)) !== resolve(r))
  const root = roots.find((r) => strictlyInside(path, r))
  if (!root) throw denied('outside allowed roots')
  const repo = rec.repoRoot
  if (key(path) === key(repo) || strictlyInside(repo, path))
    throw denied('is or contains the repository root')
  if (strictlyInside(path, repo) && !strictlyInside(path, join(repo, '.agy', 'worktrees')))
    throw denied('inside the main checkout, outside .agy/worktrees')
  // No link may sit between the allowed root (inclusive) and the worktree's parent; links above
  // the root are fine. The worktree dir itself may be one: it is removed as a link only.
  const segs = relative(resolve(root), dirname(path)).split(sep).filter(Boolean)
  let cur = resolve(root)
  for (let i = -1; i < segs.length; i++) {
    if (i >= 0) cur = join(cur, segs[i])
    try {
      if ((await fs.lstat(cur)).isSymbolicLink()) throw denied(`${cur} is a link`)
    } catch (e) {
      if (e instanceof GitError) throw e
      if (code(e) === 'ENOENT') break
      throw e
    }
  }

  const listed = await listWorktreePaths(repo)
  if (listed === null) return 'busy' // cannot tell whether another worktree lives inside
  if (listed.some((p) => strictlyInside(p, path))) return 'nested'

  try {
    await (opts.removeTree ?? removeTreeNoFollow)(path)
  } catch (e) {
    if (BUSY.has(code(e) ?? '')) return 'busy'
    throw e
  }

  if (listed.some((p) => key(p) === key(path))) {
    try {
      await runGitWrite(repo, 'worktree-remove', ['--force', path], hooksOff(opts.emptyHooksDir))
    } catch {
      /* the directory is already gone; prune below clears the registration */
    }
  }
  try {
    await runGitWrite(repo, 'worktree-prune', [], hooksOff(opts.emptyHooksDir))
  } catch {
    /* checked below */
  }
  const after = await listWorktreePaths(repo)
  if (after === null || after.some((p) => key(p) === key(path))) return 'busy'
  return 'removed'
}

/**
 * `git branch -d` only, and only when it loses nothing: not the default branch, not checked out
 * in any worktree, and every commit on it reachable from a remote ref or another local branch.
 */
export async function deleteBranchIfSafe(
  repoRoot: string,
  branch: string,
  deps: { write?: typeof runGitWrite; emptyHooksDir?: string } = {}
): Promise<'deleted' | 'kept'> {
  validateBranch(branch)
  const write = deps.write ?? runGitWrite
  const def = await defaultBranch(repoRoot)
  if (def !== null && def === branch) return 'kept'
  const ref = `refs/heads/${branch}`
  try {
    await runGit(repoRoot, ['rev-parse', '--verify', '--quiet', ref])
  } catch {
    return 'kept'
  }
  const wts = await runGit(repoRoot, ['worktree', 'list', '--porcelain'])
  if (wts.split(/\r?\n/).some((l) => l === `branch ${ref}`)) return 'kept'
  // --exclude (relative to refs/heads/) must precede --branches: the branch's own tip does not count as "elsewhere".
  const only = await runGit(repoRoot, [
    'rev-list',
    ref,
    '--not',
    `--exclude=${branch}`,
    '--branches',
    '--remotes'
  ])
  if (only.trim() !== '') return 'kept'
  try {
    await write(repoRoot, 'branch-delete', [branch], hooksOff(deps.emptyHooksDir))
    return 'deleted'
  } catch {
    return 'kept'
  }
}
