import * as fs from 'node:fs'
import * as fsp from 'node:fs/promises'
import { randomBytes, randomUUID } from 'node:crypto'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { normalizeCwd } from '../../shared/paths'
import { worktreeSlug } from '../../shared/slug'
import type { WorktreeRecord, WorktreeStep } from '../../shared/git-types'
import { refExists, repoState, resolveStartRef } from './repo-info'
import { GitError, runGit, runGitWrite, validateBranch } from './run-git'
import { pathKey, removeWorktree, strictlyInside } from './safe-remove'

/** Only what the app created is ever cleaned up, so this file is the list of what may be deleted. */
const key = (p: string): string => normalizeCwd(p).toLowerCase()

function isInside(child: string, parent: string): boolean {
  const c = key(child)
  const p = key(parent)
  return c === p || c.startsWith(p.endsWith('\\') ? p : `${p}\\`)
}

const STRINGS = [
  'id',
  'path',
  'cwd',
  'originFolder',
  'repoRoot',
  'branch',
  'sourceBranch',
  'startRef'
]
const STATUSES = new Set(['creating', 'ready', 'removing', 'removed', 'failed'])

/** A record read from disk must be fully formed before it can steer a deletion. */
function valid(r: unknown): r is WorktreeRecord {
  const o = r as Record<string, unknown> | null
  if (!o || typeof o !== 'object') return false
  if (!STRINGS.every((k) => typeof o[k] === 'string' && o[k] !== '')) return false
  if (typeof o.createdAt !== 'number' || typeof o.lastOpenedAt !== 'number') return false
  if (typeof o.status !== 'string' || !STATUSES.has(o.status)) return false
  if (o.allowedRoot !== undefined && (typeof o.allowedRoot !== 'string' || o.allowedRoot === ''))
    return false
  if (o.removeStartedAt !== undefined && typeof o.removeStartedAt !== 'number') return false
  return o.sessionId === undefined || typeof o.sessionId === 'string'
}

export class WorktreeStore {
  // A Map, so ids like "__proto__" are plain keys.
  private map = new Map<string, WorktreeRecord>()

  constructor(private file: string) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (Array.isArray(parsed?.items))
        for (const r of parsed.items) if (valid(r)) this.map.set(r.id, r)
    } catch {
      /* missing or corrupt: start empty, and do not overwrite until the next real write */
    }
  }

  all(): WorktreeRecord[] {
    return [...this.map.values()].map((r) => ({ ...r }))
  }

  byId(id: string): WorktreeRecord | undefined {
    const r = this.map.get(id)
    return r && { ...r }
  }

  /** The most specific live record (removed ones too with `includeRemoved`) whose cwd or path equals `cwd`, or whose directory contains it. */
  byCwd(cwd: string, o: { includeRemoved?: boolean } = {}): WorktreeRecord | undefined {
    const k = key(cwd)
    let best: WorktreeRecord | undefined
    for (const r of this.all()) {
      if (r.status === 'removed' && !o.includeRemoved) continue
      if (!(k === key(r.cwd) || k === key(r.path) || isInside(cwd, r.path))) continue
      if (!best || key(r.path).length > key(best.path).length) best = r
    }
    return best
  }

  bySession(id: string): WorktreeRecord | undefined {
    return this.all().find((r) => r.sessionId === id)
  }

  put(r: WorktreeRecord): void {
    const next = new Map(this.map).set(r.id, { ...r })
    this.save(next)
    this.map = next
  }

  patch(id: string, p: Partial<WorktreeRecord>): void {
    const cur = this.map.get(id)
    if (!cur) return
    this.put({ ...cur, ...p, id })
  }

  /** Disk first: a failed write throws and leaves memory unchanged. */
  private save(map: ReadonlyMap<string, WorktreeRecord>): void {
    fs.mkdirSync(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp`
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, items: [...map.values()] }), 'utf8')
    fs.renameSync(tmp, this.file)
  }
}

// ---------------------------------------------------------------------------------------------
// Creating a worktree
// ---------------------------------------------------------------------------------------------

const MAX_NAME_TRIES = 5
const DEFAULT_LIMITS = { files: 2000, bytes: 200 * 1024 * 1024 }
const INCLUDE_TIMEOUT_MS = 60_000

const errCode = (e: unknown): string | undefined => (e as NodeJS.ErrnoException | undefined)?.code

async function lstatOrNull(p: string): Promise<fs.Stats | null> {
  try {
    return await fsp.lstat(p)
  } catch (e) {
    if (errCode(e) === 'ENOENT' || errCode(e) === 'ENOTDIR') return null
    throw e
  }
}

const lower = pathKey

const EXCLUDE_LINES = new Set(['.agy/', '/.agy/', '.agy', '/.agy'])

/** `.agy/` in the shared info/exclude (never .gitignore), appended once. */
async function ensureExcluded(commonDir: string): Promise<void> {
  const file = join(commonDir, 'info', 'exclude')
  let text = ''
  try {
    text = await fsp.readFile(file, 'utf8')
  } catch (e) {
    if (errCode(e) !== 'ENOENT') throw e
  }
  if (text.split(/\r?\n/).some((l) => EXCLUDE_LINES.has(l.trim()))) return
  await fsp.mkdir(dirname(file), { recursive: true })
  await fsp.appendFile(file, `${text === '' || text.endsWith('\n') ? '' : '\n'}.agy/\n`, 'utf8')
}

/** A worktree must not be created through a link planted at `.agy` or the worktree root. */
async function assertNoLinks(dirs: string[]): Promise<void> {
  for (const d of dirs) {
    const st = await lstatOrNull(d)
    if (st?.isSymbolicLink())
      throw new GitError('denied', `${d} is a link; refusing to create a worktree through it`)
  }
}

export interface CreateWorktreeOptions {
  /** The record id; generated when omitted (the service sets it so progress can be addressed early). */
  id?: string
  folder: string
  sourceBranch: string
  firstMessage: string
  branchPrefix: string
  /** null: `<repo>/.agy/worktrees`; otherwise `<worktreeRoot>/<repoName>`. */
  worktreeRoot: string | null
  /** An empty directory used as core.hooksPath, so no hook runs during the checkout. */
  emptyHooksDir: string
  store: WorktreeStore
  signal: AbortSignal
  onStep(s: WorktreeStep): void
  /** Called after each file of the `.worktreeinclude` copy (a test seam for cancelling mid-copy). */
  onFile?(copied: number): void
  /** Called after the `.worktreeinclude` copy. */
  onInclude?(r: { copied: number; truncated: boolean }): void
  rand?: () => string
  now?: () => Date
}

export async function createWorktree(o: CreateWorktreeOptions): Promise<WorktreeRecord> {
  const { signal, store } = o
  const aborted = (): void => {
    if (signal.aborted) throw new GitError('cancelled', 'worktree creation was cancelled')
  }
  const step = (s: WorktreeStep): void => {
    aborted()
    o.onStep(s)
    aborted()
  }

  step('check')
  const source = validateBranch(o.sourceBranch)
  validateBranch(`${o.branchPrefix}/x`)
  const state = await repoState(o.folder)
  if (state.kind !== 'repo')
    throw new GitError(state.kind === 'no_git' ? 'no_git' : 'not_repo', 'not a git repository')
  const repoRoot = state.root
  const folder = normalizeCwd(o.folder)
  const rel = relative(repoRoot, folder)
  if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel))
    throw new GitError('denied', 'the folder is not inside its repository root')

  const inProject = o.worktreeRoot === null
  let allowedRoot: string
  if (o.worktreeRoot === null) {
    allowedRoot = join(repoRoot, '.agy', 'worktrees')
  } else {
    if (!isAbsolute(o.worktreeRoot))
      throw new GitError('denied', 'the worktree root must be an absolute path')
    allowedRoot = join(resolve(o.worktreeRoot), basename(repoRoot))
    if (lower(allowedRoot) === lower(repoRoot) || strictlyInside(allowedRoot, repoRoot))
      throw new GitError('denied', 'the worktree root must be outside the repository')
    if (strictlyInside(repoRoot, allowedRoot))
      throw new GitError('denied', 'the worktree root must not contain the repository')
  }

  const rand = o.rand ?? ((): string => randomBytes(2).toString('hex'))
  const now = o.now ?? ((): Date => new Date())
  let slug = ''
  let branch = ''
  let path = ''
  for (let i = 0; i < MAX_NAME_TRIES; i++) {
    const s = worktreeSlug(o.firstMessage, rand, now())
    const b = validateBranch(`${o.branchPrefix}/${s}`)
    const p = join(allowedRoot, s)
    if (!(await refExists(repoRoot, `refs/heads/${b}`)) && !(await lstatOrNull(p))) {
      slug = s
      branch = b
      path = p
      break
    }
  }
  if (!slug) throw new GitError('failed', 'could not find a free worktree name')

  // The record goes first, so a failure always leaves a trace.
  const rec: WorktreeRecord = {
    id: o.id ?? randomUUID(),
    path,
    cwd: rel === '' ? path : join(path, rel),
    originFolder: folder,
    repoRoot,
    branch,
    sourceBranch: source,
    startRef: source,
    createdAt: now().getTime(),
    lastOpenedAt: now().getTime(),
    allowedRoot,
    status: 'creating'
  }
  store.put(rec)

  let addStarted = false
  let startSha = ''
  try {
    const found = await resolveStartRef(repoRoot, source)
    if (!found) throw new GitError('failed', `source branch "${source}" does not exist`)
    const start = { full: found.full, short: found.ref }
    // The exact commit the new branch starts at: cleanup deletes the branch only while it is still here.
    startSha = (await runGit(repoRoot, ['rev-parse', `${start.full}^{commit}`])).trim()
    rec.startRef = start.short
    store.patch(rec.id, { startRef: start.short })

    step('exclude')
    if (inProject) {
      await ensureExcluded(state.commonDir)
      await assertNoLinks([join(repoRoot, '.agy'), allowedRoot])
    } else {
      await assertNoLinks([allowedRoot])
    }

    step('add')
    addStarted = true
    await runGitWrite(
      repoRoot,
      'worktree-add',
      ['--no-checkout', '--no-track', '-b', branch, path, start.full],
      // Every write runs with hooks switched off (reference-transaction would run otherwise).
      { signal, config: { 'core.hooksPath': o.emptyHooksDir } }
    )

    step('checkout')
    // An empty hooks directory switches off post-checkout and every other hook.
    await runGitWrite(path, 'checkout', [branch], {
      signal,
      config: { 'core.hooksPath': o.emptyHooksDir }
    })

    if (rel !== '' && !(await lstatOrNull(rec.cwd))?.isDirectory())
      throw new GitError(
        'failed',
        "这个文件夹在源分支上不存在 (This folder doesn't exist on the source branch)"
      )

    step('include')
    const copied = await copyWorktreeInclude(repoRoot, path, DEFAULT_LIMITS, signal, o.onFile)
    o.onInclude?.(copied)
    aborted()

    store.patch(rec.id, { status: 'ready' })
    o.onStep('done')
    return { ...rec, status: 'ready' }
  } catch (e) {
    let note = ''
    if (addStarted) {
      let removed = false
      try {
        const r = await removeWorktree(
          { ...rec },
          {
            allowedRoots: [allowedRoot],
            emptyHooksDir: o.emptyHooksDir
          }
        )
        removed = r === 'removed'
        if (!removed) note = ` (${path} could not be removed completely)`
      } catch (e2) {
        note = ` (cleanup of ${path} failed: ${(e2 as Error).message})`
      }
      // Only after the registration is gone, and only while the branch still sits at its start commit.
      if (removed && startSha) {
        try {
          if (await refExists(repoRoot, `refs/heads/${branch}`))
            await runGitWrite(repoRoot, 'ref-delete', [`refs/heads/${branch}`, startSha], {
              config: { 'core.hooksPath': o.emptyHooksDir }
            })
        } catch {
          note += ` (branch ${branch} was kept: it no longer points at its start commit)`
        }
      } else if (removed) {
        note += ` (branch ${branch} was kept)`
      }
    }
    try {
      store.patch(rec.id, { status: 'failed' })
    } catch {
      /* the original error matters more */
    }
    if (note && e instanceof Error) e.message += note
    throw e
  }
}

/**
 * Copies untracked files that match `.worktreeinclude` (gitignore syntax) AND are git-ignored from
 * the main checkout into the new worktree. Never follows or copies a link, never overwrites.
 */
export async function copyWorktreeInclude(
  repoRoot: string,
  dest: string,
  limits: { files: number; bytes: number } = DEFAULT_LIMITS,
  signal?: AbortSignal,
  onFile?: (copied: number) => void
): Promise<{ copied: number; truncated: boolean }> {
  const aborted = (): void => {
    if (signal?.aborted) throw new GitError('cancelled', 'worktree creation was cancelled')
  }
  aborted()
  const includeFile = join(repoRoot, '.worktreeinclude')
  const st = await lstatOrNull(includeFile)
  if (!st || !st.isFile()) return { copied: 0, truncated: false }

  const out = await runGit(
    repoRoot,
    ['ls-files', '-z', '--others', '--ignored', `--exclude-from=${includeFile}`],
    { timeoutMs: INCLUDE_TIMEOUT_MS, signal }
  )
  const candidates = out.split('\0').filter(Boolean)
  if (candidates.length === 0) return { copied: 0, truncated: false }

  // Only what git itself ignores: an include pattern never pulls in a file that is not ignored.
  let ignoredOut = ''
  try {
    ignoredOut = await runGit(repoRoot, ['check-ignore', '-z', '--stdin'], {
      input: candidates.join('\0') + '\0',
      timeoutMs: INCLUDE_TIMEOUT_MS,
      signal
    })
  } catch (e) {
    if (e instanceof GitError && e.code === 'cancelled') throw e
    // Exit 1 with nothing on stderr: none of them is ignored.
    if (!(e instanceof GitError && e.code === 'failed' && e.stderr.trim() === '')) throw e
  }
  const ignored = new Set(ignoredOut.split('\0').filter(Boolean))
  const paths = candidates.filter((p) => ignored.has(p)).sort()

  let copied = 0
  let bytes = 0
  for (const p of paths) {
    aborted()
    const parts = p.split('/')
    if (
      parts.some((s) => s === '' || s === '.' || s === '..' || s.includes('\\') || s.includes(':'))
    )
      continue
    // Every component under the repo root must be a plain directory, the last a plain file.
    let cur = repoRoot
    let plain = true
    for (let i = 0; i < parts.length && plain; i++) {
      cur = join(cur, parts[i])
      const s = await lstatOrNull(cur)
      plain = !!s && !s.isSymbolicLink() && (i === parts.length - 1 ? s.isFile() : s.isDirectory())
    }
    if (!plain) continue
    const size = (await fsp.lstat(cur)).size
    if (copied + 1 > limits.files || bytes + size > limits.bytes) return { copied, truncated: true }

    // The destination side too: the start branch may track a link where the main checkout has a dir.
    let target = dest
    let ok = true
    for (let i = 0; i < parts.length - 1 && ok; i++) {
      target = join(target, parts[i])
      const s = await lstatOrNull(target)
      if (!s) await fsp.mkdir(target)
      else ok = s.isDirectory() && !s.isSymbolicLink()
    }
    if (!ok) continue
    target = join(target, parts[parts.length - 1])
    if (await lstatOrNull(target)) continue
    try {
      await fsp.copyFile(cur, target, fs.constants.COPYFILE_EXCL)
    } catch (e) {
      if (errCode(e) === 'EEXIST') continue
      throw e
    }
    copied++
    bytes += size
    onFile?.(copied)
  }
  return { copied, truncated: false }
}
