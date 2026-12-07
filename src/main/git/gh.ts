import { execFile } from 'node:child_process'
import { tmpdir } from 'node:os'
import type { GhStatus, PrInfo } from '../../shared/git-types'
import { defaultBranch } from './repo-info'
import { GitError, gitEnv, runGit, validateBranch } from './run-git'

/**
 * The only door to the GitHub CLI. Always started from os.tmpdir() (a gh.exe planted in the
 * project must not run), with an args array, no shell, no prompts and a 15 s timeout.
 * Repo-scoped calls pass `-R owner/repo` taken from the git remote, never from the renderer.
 */

type ExecCb = (
  err: (Error & { code?: string | number; killed?: boolean }) | null,
  stdout: string,
  stderr: string
) => void
type ExecOpts = {
  cwd: string
  env: NodeJS.ProcessEnv
  windowsHide: boolean
  maxBuffer: number
  timeout: number
}
type ExecLike = (cmd: string, args: string[], opts: ExecOpts, cb: ExecCb) => unknown

let exec: ExecLike = execFile as unknown as ExecLike

const TIMEOUT_MS = 15_000
const CACHE_MS = 60_000
const statusCache = new Map<string, { at: number; value: Promise<GhStatus> }>()
const prCache = new Map<string, { at: number; value: Promise<PrInfo | null> }>()

/** Test seam: replace the exec function (null restores the real one) and clear the caches. */
export function __setGhExec(fn: ExecLike | null): void {
  exec = fn ?? (execFile as unknown as ExecLike)
  statusCache.clear()
  prCache.clear()
}

type GhResult = { ok: true; stdout: string } | { ok: false; missing: boolean }

export function runGh(args: string[]): Promise<GhResult> {
  return new Promise((resolve) => {
    try {
      exec(
        'gh',
        args,
        {
          cwd: tmpdir(),
          env: { ...gitEnv(), GH_PROMPT_DISABLED: '1' },
          windowsHide: true,
          maxBuffer: 4 * 1024 * 1024,
          timeout: TIMEOUT_MS
        },
        (err, stdout) =>
          resolve(
            err
              ? { ok: false, missing: err.code === 'ENOENT' }
              : { ok: true, stdout: String(stdout) }
          )
      )
    } catch {
      resolve({ ok: false, missing: true })
    }
  })
}

/** `owner/repo` of the first GitHub remote in `git remote -v` output (https, scp-style or ssh). */
export function parseGithubRemote(remoteV: string): { owner: string; repo: string } | null {
  for (const line of remoteV.split(/\r?\n/)) {
    const m =
      /(?:https?:\/\/(?:[^@/\s]+@)?|ssh:\/\/(?:[^@/\s]+@)?|git@)github\.com[/:]([A-Za-z0-9][A-Za-z0-9-]*)\/([A-Za-z0-9._-]+?)(?:\.git)?(?:\s|\/|$)/.exec(
        line
      )
    if (m) return { owner: m[1], repo: m[2] }
  }
  return null
}

/** The repo's GitHub identity, or null for no repo, no remote or a non-GitHub remote. */
export async function githubOf(cwd: string): Promise<{ owner: string; repo: string } | null> {
  try {
    return parseGithubRemote(await runGit(cwd, ['remote', '-v']))
  } catch (e) {
    if (e instanceof GitError) return null
    throw e
  }
}

async function cacheRoot(cwd: string): Promise<string> {
  try {
    return (await runGit(cwd, ['rev-parse', '--show-toplevel'])).trim() || cwd
  } catch {
    return cwd
  }
}

function cached<T>(
  map: Map<string, { at: number; value: Promise<T> }>,
  key: string,
  run: () => Promise<T>
): Promise<T> {
  const hit = map.get(key)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value
  const value = run()
  map.set(key, { at: Date.now(), value })
  return value
}

/** gh installed / logged in, and the repo's GitHub identity. Cached 60 s per repo root. */
export async function ghStatus(cwd: string): Promise<GhStatus> {
  const root = await cacheRoot(cwd)
  return cached(statusCache, root, async () => {
    const [auth, github] = await Promise.all([runGh(['auth', 'status']), githubOf(cwd)])
    if (!auth.ok && auth.missing) return { installed: false, authed: false, github }
    return { installed: true, authed: auth.ok, github }
  })
}

type PrRow = {
  url?: unknown
  number?: unknown
  state?: unknown
  isDraft?: unknown
  isCrossRepository?: unknown
  headRepositoryOwner?: { login?: unknown } | null
}

/**
 * The PR of `branch` (state DRAFT when it is an open draft); null when none, or gh cannot say.
 * `--head` matches the branch name in forks too, so only PRs from this repo count; on the
 * default branch only an open PR counts (old closed / merged ones from `main` are noise).
 */
export async function prForBranch(cwd: string, branch: string): Promise<PrInfo | null> {
  validateBranch(branch)
  const github = await githubOf(cwd)
  if (!github) return null
  const root = await cacheRoot(cwd)
  return cached(prCache, `${root}\0${branch}`, async () => {
    const onDefault = (await defaultBranch(root).catch(() => null)) === branch
    const r = await runGh([
      'pr',
      'list',
      // `pr view <branch>` would take an all-digit branch name for a PR number.
      '--head',
      branch,
      '-R',
      `${github.owner}/${github.repo}`,
      '--state',
      'all',
      '--limit',
      '30',
      '--json',
      'url,number,state,isDraft,isCrossRepository,headRepositoryOwner'
    ])
    if (!r.ok) return null // no PR for the branch, or gh failed: same answer for the caller
    try {
      const list = JSON.parse(r.stdout) as unknown
      const owner = github.owner.toLowerCase()
      const j = (Array.isArray(list) ? (list as PrRow[]) : []).find(
        (p) =>
          !!p &&
          p.isCrossRepository === false &&
          typeof p.headRepositoryOwner?.login === 'string' &&
          p.headRepositoryOwner.login.toLowerCase() === owner &&
          (!onDefault || p.state === 'OPEN')
      )
      if (!j || typeof j.url !== 'string' || typeof j.number !== 'number') return null
      const state =
        j.state === 'OPEN' && j.isDraft === true
          ? 'DRAFT'
          : j.state === 'OPEN' || j.state === 'MERGED' || j.state === 'CLOSED'
            ? j.state
            : undefined
      return { url: j.url, number: j.number, branch, ...(state ? { state } : {}) }
    } catch {
      return null
    }
  })
}
