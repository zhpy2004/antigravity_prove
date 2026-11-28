import { execFile } from 'node:child_process'
import { tmpdir } from 'node:os'

/**
 * The only door to the git binary. Reads go through an allowlist (`runGit`); the few writes the
 * host may do go through `runGitWrite`. The host never changes the main checkout's index,
 * working tree or branch, and never commits, pushes or fetches.
 */

export type GitErrorCode = 'no_git' | 'not_repo' | 'timeout' | 'denied' | 'failed' | 'cancelled'

export class GitError extends Error {
  code: GitErrorCode
  stderr: string
  constructor(code: GitErrorCode, message: string, stderr = '') {
    super(message)
    this.name = 'GitError'
    this.code = code
    this.stderr = stderr
  }
}

export type GitWriteOp =
  | 'worktree-add'
  | 'worktree-remove'
  | 'worktree-prune'
  | 'checkout'
  | 'branch-delete'
  | 'ref-delete'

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
  signal?: AbortSignal
}
type ExecLike = (
  cmd: string,
  args: string[],
  opts: ExecOpts,
  cb: ExecCb
) => { stdin?: { end(data?: string): void } | null; kill?: () => unknown } | undefined | void

let exec: ExecLike = execFile as unknown as ExecLike
let versionCache: Promise<boolean> | null = null

/** Test seam: replace the exec function (null restores the real one) and reset the version cache. */
export function __setExec(fn: ExecLike | null): void {
  exec = fn ?? (execFile as unknown as ExecLike)
  versionCache = null
}

const MAX_BUFFER = 32 * 1024 * 1024
const READ_TIMEOUT_MS = 15_000
const LONG_TIMEOUT_MS = 120_000

const GIT_ENV = {
  GIT_TERMINAL_PROMPT: '0',
  LC_ALL: 'C',
  GIT_NO_LAZY_FETCH: '1',
  GIT_OPTIONAL_LOCKS: '0'
}

/** Variables that would point every call at another repository. */
const REDIRECTING = new Set([
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_COMMON_DIR',
  'GIT_OBJECT_DIRECTORY'
])

/** The environment for every git/gh child: no prompts, no inherited repository redirection. */
export function gitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, ...GIT_ENV }
  for (const k of Object.keys(env)) if (REDIRECTING.has(k.toUpperCase())) delete env[k]
  return env
}

const READ_COMMANDS = new Set([
  'rev-parse',
  'symbolic-ref',
  'for-each-ref',
  'merge-base',
  'rev-list',
  'diff',
  'show',
  'log',
  'ls-files',
  'status',
  'check-ignore'
])

const OUTPUT_ABBREV = /^--o(u(t(p(u(t)?)?)?)?)?(=|$)/

function isAllowedRead(args: string[]): boolean {
  const [cmd, sub] = args
  if (!cmd) return false
  if (READ_COMMANDS.has(cmd)) {
    // diff/show/log can write a file with --output (git accepts any unambiguous prefix).
    if (['diff', 'show', 'log'].includes(cmd) && args.some((a) => OUTPUT_ABBREV.test(a)))
      return false
    // symbolic-ref can rewrite or delete a ref: only `[-q|--quiet] [--short] <one ref>` passes.
    if (cmd === 'symbolic-ref') {
      const rest = args.slice(1)
      const refs = rest.filter((a) => !['-q', '--quiet', '--short'].includes(a))
      return refs.length === 1 && !refs[0].startsWith('-')
    }
    return true
  }
  if (cmd === 'worktree') return sub === 'list'
  if (cmd === 'remote') {
    if (args.length === 1) return true
    if (args.length === 2) return sub === '-v'
    return args.length === 3 && sub === 'get-url' && !args[2].startsWith('-')
  }
  if (cmd === 'config') return args.length === 3 && sub === '--get' && !args[2].startsWith('-')
  return false
}

function toGitError(
  err: NonNullable<Parameters<ExecCb>[0]>,
  stderr: string,
  args: string[]
): GitError {
  if (err.code === 'ENOENT') return new GitError('no_git', 'git is not installed')
  // Node also sets `killed` for maxBuffer and abort, so those are told apart first.
  if (err.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER')
    return new GitError('failed', `git ${args[0]} output too large`, stderr)
  if (err.name === 'AbortError' || err.code === 'ABORT_ERR')
    return new GitError('cancelled', `git ${args[0]} was cancelled`, stderr)
  if (err.killed) return new GitError('timeout', `git ${args[0]} timed out`, stderr)
  if (/not a git repository/i.test(stderr))
    return new GitError('not_repo', 'not a git repository', stderr)
  return new GitError('failed', `git ${args[0]} failed: ${stderr.trim() || err.message}`, stderr)
}

function spawnGit(
  cwd: string,
  config: Record<string, string> | undefined,
  args: string[],
  timeoutMs: number,
  o: { input?: string; signal?: AbortSignal } = {}
): Promise<string> {
  // fsmonitor is a repo-controlled hook that would run a program from an untrusted repo.
  const full = ['-C', cwd, '-c', 'core.quotepath=false', '-c', 'core.fsmonitor=false']
  for (const [k, v] of Object.entries(config ?? {})) full.push('-c', `${k}=${v}`)
  full.push(...args)
  return new Promise<string>((resolve, reject) => {
    let done = false
    let child: ReturnType<ExecLike>
    const finish = (fn: () => void): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      fn()
    }
    const timer = setTimeout(() => {
      finish(() => {
        try {
          child?.kill?.()
        } catch {
          /* already gone */
        }
        reject(new GitError('timeout', `git ${args[0]} timed out`))
      })
    }, timeoutMs)
    try {
      child = exec(
        'git',
        full,
        {
          // Started outside the project so a git.exe planted in it cannot run first.
          cwd: tmpdir(),
          env: gitEnv(),
          windowsHide: true,
          maxBuffer: MAX_BUFFER,
          timeout: timeoutMs,
          ...(o.signal ? { signal: o.signal } : {})
        },
        (err, stdout, stderr) =>
          finish(() =>
            err ? reject(toGitError(err, String(stderr ?? ''), args)) : resolve(String(stdout))
          )
      )
    } catch (e) {
      finish(() =>
        reject(new GitError('failed', `git ${args[0]} could not start: ${(e as Error).message}`))
      )
      return
    }
    if (o.input !== undefined) child?.stdin?.end(o.input)
  })
}

/** Read-only git. Anything outside the allowlist is `denied` without starting a process. */
export function runGit(
  cwd: string,
  args: string[],
  o: { timeoutMs?: number; input?: string; signal?: AbortSignal } = {}
): Promise<string> {
  if (!isAllowedRead(args)) {
    return Promise.reject(new GitError('denied', `git ${args[0] ?? ''} is not allowed`))
  }
  // Repo-controlled diff.external and textconv drivers would run programs from an untrusted repo.
  let safe = args
  if (['diff', 'show', 'log'].includes(args[0])) {
    const add = ['--no-ext-diff', '--no-textconv'].filter((f) => !args.includes(f))
    safe = [args[0], ...add, ...args.slice(1)]
  }
  return spawnGit(cwd, undefined, safe, o.timeoutMs ?? READ_TIMEOUT_MS, {
    input: o.input,
    signal: o.signal
  })
}

const WRITE_PREFIX: Record<GitWriteOp, string[]> = {
  'worktree-add': ['worktree', 'add'],
  'worktree-remove': ['worktree', 'remove'],
  'worktree-prune': ['worktree', 'prune'],
  checkout: ['checkout'],
  'branch-delete': ['branch', '-d'],
  // Compare-and-delete: `update-ref -d <ref> <sha>` only removes the ref while it still equals <sha>.
  'ref-delete': ['update-ref', '-d']
}

/** The few writes the host performs: worktree add/remove/prune, checkout inside a new worktree, branch -d. */
export function runGitWrite(
  cwd: string,
  op: GitWriteOp,
  args: string[],
  o: {
    timeoutMs?: number
    signal?: AbortSignal
    /** Extra `-c key=value` pairs placed before the subcommand. */
    config?: Record<string, string>
  } = {}
): Promise<string> {
  const prefix = WRITE_PREFIX[op]
  if (!prefix)
    return Promise.reject(new GitError('denied', `git write op ${String(op)} is not allowed`))
  if (op === 'ref-delete') {
    const [ref, sha, ...rest] = args
    if (
      rest.length > 0 ||
      typeof ref !== 'string' ||
      !ref.startsWith('refs/heads/') ||
      typeof sha !== 'string' ||
      !/^([0-9a-f]{40}|[0-9a-f]{64})$/.test(sha)
    )
      return Promise.reject(new GitError('denied', 'ref-delete takes refs/heads/<branch> <sha>'))
    try {
      validateBranch(ref.slice('refs/heads/'.length))
    } catch (e) {
      return Promise.reject(e)
    }
  }
  const timeout =
    o.timeoutMs ?? (op === 'worktree-add' || op === 'checkout' ? LONG_TIMEOUT_MS : READ_TIMEOUT_MS)
  return spawnGit(cwd, o.config, [...prefix, ...args], timeout, { signal: o.signal })
}

/** Branch names from the renderer: no flag-like or ref-syntax-breaking names. Returns the name. */
export function validateBranch(name: string): string {
  const bad =
    typeof name !== 'string' ||
    name === '' ||
    name.startsWith('-') ||
    name.startsWith('/') ||
    name.endsWith('/') ||
    name.endsWith('.') ||
    name.endsWith('.lock') ||
    name === '@' ||
    name.includes('..') ||
    name.includes('//') ||
    name.includes('@{') ||
    // eslint-disable-next-line no-control-regex
    /[\s\x00-\x1f\x7f~^:?*[\\]/.test(name)
  if (bad) throw new GitError('denied', `invalid branch name: ${JSON.stringify(name)}`)
  return name
}

/** git 2.25+ is required (worktree and restore behaviour); older counts as missing. Cached. */
export function gitVersionOk(): Promise<boolean> {
  versionCache ??= new Promise<boolean>((resolve) => {
    try {
      exec(
        'git',
        ['--version'],
        {
          cwd: tmpdir(),
          env: gitEnv(),
          windowsHide: true,
          maxBuffer: MAX_BUFFER,
          timeout: READ_TIMEOUT_MS
        },
        (err, stdout) => {
          const m = err ? null : /git version (\d+)\.(\d+)/.exec(String(stdout))
          if (!m) return resolve(false)
          const major = Number(m[1])
          const minor = Number(m[2])
          resolve(major > 2 || (major === 2 && minor >= 25))
        }
      )
    } catch {
      resolve(false)
    }
  })
  return versionCache
}
