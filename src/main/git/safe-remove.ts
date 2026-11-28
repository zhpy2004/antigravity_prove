import * as fs from 'node:fs/promises'
import { resolve, dirname, sep } from 'node:path'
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

async function unlinkFile(p: string): Promise<void> {
  try {
    await fs.unlink(p)
  } catch (e) {
    if (code(e) === 'ENOENT') return
    if (code(e) !== 'EPERM' && code(e) !== 'EACCES') throw e
    // A read-only file: clear the attribute once and retry (still the link/file itself).
    await fs.chmod(p, 0o666)
    await fs.unlink(p)
  }
}

/** Removes `dir`. A symlink/junction (at any depth, including `dir` itself) is removed as a link only. */
export async function removeTreeNoFollow(dir: string): Promise<void> {
  let st
  try {
    st = await fs.lstat(dir)
  } catch (e) {
    if (code(e) === 'ENOENT') return
    throw e
  }
  if (st.isSymbolicLink()) {
    try {
      await unlinkFile(dir)
    } catch (e) {
      if (code(e) === 'ENOENT') return
      // Directory junctions may refuse unlink; rmdir on a link never touches the target.
      await fs.rmdir(dir)
    }
    return
  }
  if (!st.isDirectory()) {
    await unlinkFile(dir)
    return
  }
  for (const name of await fs.readdir(dir)) await removeTreeNoFollow(resolve(dir, name))
  try {
    await fs.rmdir(dir)
  } catch (e) {
    if (code(e) !== 'ENOENT') throw e
  }
}

const key = (p: string): string => normalizeCwd(resolve(p)).toLowerCase()

/** True when `child` is strictly inside `parent` (lexically, after resolving `..`). */
function strictlyInside(child: string, parent: string): boolean {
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

export type RemoveWorktreeOptions = {
  /** Directories a worktree may live under: `<repo>/.agy/worktrees` and the configured custom root. */
  allowedRoots: string[]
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

  if (!opts.allowedRoots.some((r) => strictlyInside(path, r))) throw denied('outside allowed roots')
  if (key(path) === key(rec.repoRoot)) throw denied('is the repository root')
  // No link may sit between the allowed root and the worktree (the worktree dir itself may be
  // one: that is removed as a link only).
  try {
    const parentReal = await fs.realpath(dirname(path))
    if (key(parentReal) !== key(dirname(path))) throw denied('parent path goes through a link')
  } catch (e) {
    if (e instanceof GitError) throw e
    if (code(e) !== 'ENOENT') throw e
  }

  const listed = await listWorktreePaths(rec.repoRoot)
  if (listed?.some((p) => strictlyInside(p, path))) return 'nested'

  try {
    await (opts.removeTree ?? removeTreeNoFollow)(path)
  } catch (e) {
    if (BUSY.has(code(e) ?? '')) return 'busy'
    throw e
  }

  if (listed !== null) {
    if (listed.some((p) => key(p) === key(path)) && !path.startsWith('-')) {
      try {
        await runGitWrite(rec.repoRoot, 'worktree-remove', ['--force', path])
      } catch {
        /* the directory is already gone; prune below clears the registration */
      }
    }
    try {
      await runGitWrite(rec.repoRoot, 'worktree-prune', [])
    } catch {
      /* checked below */
    }
    const after = await listWorktreePaths(rec.repoRoot)
    if (after?.some((p) => key(p) === key(path))) return 'busy'
  }
  return 'removed'
}

/**
 * `git branch -d` only, and only when it loses nothing: not the default branch, not checked out
 * in any worktree, and no commits that exist on no remote.
 */
export async function deleteBranchIfSafe(
  repoRoot: string,
  branch: string
): Promise<'deleted' | 'kept'> {
  validateBranch(branch)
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
  const unpushed = await runGit(repoRoot, ['rev-list', ref, '--not', '--remotes'])
  if (unpushed.trim() !== '') return 'kept'
  try {
    await runGitWrite(repoRoot, 'branch-delete', [branch])
    return 'deleted'
  } catch {
    return 'kept'
  }
}
