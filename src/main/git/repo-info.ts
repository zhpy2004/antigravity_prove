import { statSync } from 'node:fs'
import { resolve } from 'node:path'
import type { BaseInfo, BranchList, RepoState } from '../../shared/git-types'
import { normalizeCwd } from '../../shared/paths'
import { GitError, gitVersionOk, runGit, validateBranch } from './run-git'

/** Runs a read that exits non-zero for "no" (verify --quiet, merge-base); null then. Other errors propagate. */
async function tryGit(cwd: string, args: string[]): Promise<string | null> {
  try {
    return (await runGit(cwd, args)).trim()
  } catch (e) {
    if (e instanceof GitError && e.code === 'failed') return null
    throw e
  }
}

function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}

export async function repoState(cwd: string): Promise<RepoState> {
  if (!(await gitVersionOk())) return { kind: 'no_git' }
  if (!isDir(cwd)) return { kind: 'not_repo' }
  let out: string
  try {
    out = await runGit(cwd, ['rev-parse', '--show-toplevel', '--git-common-dir'])
  } catch (e) {
    if (e instanceof GitError) {
      if (e.code === 'no_git') return { kind: 'no_git' }
      // Not a repo, or a bare repo / the inside of .git (no work tree). Anything else
      // (dubious ownership, corruption, permissions) is a real error and propagates.
      if (e.code === 'not_repo') return { kind: 'not_repo' }
      if (e.code === 'failed' && /must be run in a work tree|bare repository/i.test(e.stderr))
        return { kind: 'not_repo' }
    }
    throw e
  }
  const [top, common] = out.split(/\r?\n/)
  if (!top || !common) return { kind: 'not_repo' }
  // Detached HEAD: symbolic-ref exits 1. Empty repo: HEAD is a symbolic ref to an unborn branch.
  const branch = (await tryGit(cwd, ['symbolic-ref', '-q', '--short', 'HEAD'])) || null
  const head = (await tryGit(cwd, ['rev-parse', '--verify', '--quiet', 'HEAD'])) || null
  return {
    kind: 'repo',
    root: normalizeCwd(top),
    commonDir: normalizeCwd(resolve(cwd, common)),
    branch,
    head
  }
}

export async function refExists(root: string, fullRef: string): Promise<boolean> {
  return (await tryGit(root, ['rev-parse', '--verify', '--quiet', `${fullRef}^{commit}`])) !== null
}

/** origin/HEAD's target if set, else main, else master (local or origin); null when none exists. */
export async function defaultBranch(root: string): Promise<string | null> {
  const head = await tryGit(root, ['symbolic-ref', '-q', '--short', 'refs/remotes/origin/HEAD'])
  if (head?.startsWith('origin/')) return head.slice('origin/'.length)
  for (const name of ['main', 'master']) {
    if (
      (await refExists(root, `refs/heads/${name}`)) ||
      (await refExists(root, `refs/remotes/origin/${name}`))
    ) {
      return name
    }
  }
  return null
}

/** `origin/<name>` if it exists, else the local branch, else a picked remote ("origin/x"); null if none. */
export async function resolveStartRef(
  root: string,
  name: string
): Promise<{ full: string; ref: string } | null> {
  const candidates = [
    { full: `refs/remotes/origin/${name}`, ref: `origin/${name}` },
    { full: `refs/heads/${name}`, ref: name },
    { full: `refs/remotes/${name}`, ref: name }
  ]
  for (const c of candidates) if (await refExists(root, c.full)) return c
  return null
}

/** The base to compare against: `origin/<branch>` if it exists, else the local branch. null = default branch. */
export async function resolveBase(root: string, branch: string | null): Promise<BaseInfo> {
  const def = await defaultBranch(root)
  const name = branch === null ? def : validateBranch(branch)
  const unknown: BaseInfo = {
    branch: name ?? '',
    ref: '',
    mergeBase: null,
    ahead: 0,
    behind: 0,
    unknown: true,
    isDefault: name !== null && name === def
  }
  if (name === null) return unknown

  const found = await resolveStartRef(root, name)
  if (!found) return unknown
  unknown.ref = found.ref

  const hasHead = (await tryGit(root, ['rev-parse', '--verify', '--quiet', 'HEAD'])) !== null
  if (!hasHead) return unknown
  const mergeBase = await tryGit(root, ['merge-base', found.full, 'HEAD'])
  if (!mergeBase) return unknown
  const counts = await tryGit(root, ['rev-list', '--left-right', '--count', `${found.full}...HEAD`])
  const [behind, ahead] = (counts ?? '0\t0').split(/\s+/).map((n) => Number(n) || 0)
  return { ...unknown, mergeBase, ahead, behind, unknown: false }
}

export async function listBranches(root: string): Promise<BranchList> {
  const out = await runGit(root, [
    'for-each-ref',
    '--format=%(refname)',
    'refs/heads',
    'refs/remotes'
  ])
  const local: string[] = []
  const remote: string[] = []
  for (const line of out.split(/\r?\n/)) {
    if (line.startsWith('refs/heads/')) local.push(line.slice('refs/heads/'.length))
    else if (line.startsWith('refs/remotes/') && !line.endsWith('/HEAD'))
      remote.push(line.slice('refs/remotes/'.length))
  }
  local.sort()
  remote.sort()
  return { defaultBranch: await defaultBranch(root), local, remote }
}
