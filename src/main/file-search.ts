import { execFile } from 'node:child_process'
import { lstatSync, readdirSync, realpathSync, watch as fsWatch } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { normalizeCwd } from '../shared/paths'
import { gitEnv } from './git/run-git'
import { normalizeAdditionalDirectories, validateWorkspaceDirectory } from './workspace-scope-store'

type Run = (cmd: string, args: string[], cwd: string) => Promise<string | null>

interface WatcherLike {
  close(): void
}

type WatchFn = (target: string, onChange: () => void) => WatcherLike | null

export interface FileSearchIndexOptions {
  run?: Run
  now?: () => number
  ttlMs?: number
  watch?: WatchFn
  maxRoots?: number
}

export interface SearchOptions {
  limit?: number
  additionalDirectories?: readonly string[]
}

const SKIP = new Set(['.git', 'node_modules', 'out', 'dist', 'build'])
const WALK_MAX = 20_000
const DEFAULT_TTL_MS = 30_000
const DEFAULT_MAX_ROOTS = 32
const DEFAULT_RUN_TIMEOUT_MS = 15_000
const WINDOWS_DRIVE_RE = /^[A-Za-z]:/

const defaultRun: Run = (cmd, args, cwd) =>
  new Promise((resolvePromise) =>
    execFile(
      cmd,
      args,
      {
        cwd,
        env: gitEnv(),
        maxBuffer: 32 * 1024 * 1024,
        timeout: DEFAULT_RUN_TIMEOUT_MS,
        windowsHide: true
      },
      (err, out) => resolvePromise(err ? null : out)
    )
  )

const defaultWatch: WatchFn = (target, onChange) => {
  try {
    const w = fsWatch(target, { persistent: false }, () => onChange())
    w.unref?.()
    return w
  } catch {
    return null
  }
}

function rootKey(dir: string): string {
  const norm = normalizeCwd(dir)
  return process.platform === 'win32' || /^[A-Za-z]:\\/.test(norm) ? norm.toLowerCase() : norm
}

function isSafeRelativeEntry(entry: string): boolean {
  if (!entry || /[\0\r\n]/.test(entry)) return false
  const slash = entry.replace(/\\/g, '/')
  if (slash.startsWith('/') || WINDOWS_DRIVE_RE.test(slash) || isAbsolute(entry)) return false
  const parts = slash.split('/')
  return parts.every((p) => p !== '' && p !== '.' && p !== '..')
}

function isContainedRegularFile(rootReal: string, rel: string): boolean {
  try {
    const full = resolve(rootReal, ...rel.split('/'))
    const meta = lstatSync(full)
    if (!meta.isFile() || meta.isSymbolicLink() || meta.nlink !== 1) return false
    const real = realpathSync(full)
    const back = relative(rootReal, real)
    return back !== '' && !back.startsWith('..') && !isAbsolute(back)
  } catch {
    return false
  }
}

/** Relative paths ("/"-separated) under `dir`, skipping SKIP folders and symlinks, bounded by WALK_MAX. */
function walk(dir: string): string[] {
  const out: string[] = []
  const stack = ['']
  let seen = 0
  while (stack.length && seen < WALK_MAX) {
    const rel = stack.pop()!
    let entries
    try {
      entries = readdirSync(join(dir, rel), { withFileTypes: true })
    } catch {
      continue
    }
    for (const e of entries) {
      if (++seen > WALK_MAX) break
      if (e.isSymbolicLink()) continue
      const p = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) {
        if (!SKIP.has(e.name)) stack.push(p)
      } else if (e.isFile() && isSafeRelativeEntry(p)) {
        out.push(p)
      }
    }
  }
  return out
}

function isWordBoundary(text: string, i: number): boolean {
  if (i === 0) return true
  const prev = text[i - 1]
  const cur = text[i]
  if (prev === '/' || prev === '-' || prev === '_' || prev === '.' || prev === ' ') return true
  return prev >= 'a' && prev <= 'z' && cur >= 'A' && cur <= 'Z'
}

function subsequenceScore(lower: string, query: string, original: string): number | null {
  let qi = 0
  let prevMatch = -2
  let score = 0
  for (let i = 0; i < lower.length && qi < query.length; i++) {
    if (lower[i] !== query[qi]) continue
    if (i === prevMatch + 1) score += 16
    else if (prevMatch >= 0) score -= Math.min(8, i - prevMatch - 1)
    if (isWordBoundary(original, i)) score += 12
    prevMatch = i
    qi++
  }
  return qi === query.length ? score : null
}

function scoreMatch(rel: string, query: string): number | null {
  if (!query) return 0
  const lower = rel.toLowerCase()
  const slashIdx = rel.lastIndexOf('/')
  const name = slashIdx >= 0 ? rel.slice(slashIdx + 1) : rel
  const nameLower = name.toLowerCase()

  const namePos = nameLower.indexOf(query)
  if (namePos >= 0) {
    return 4000 + (namePos === 0 ? 500 : 0) - namePos * 2 - name.length * 0.1 - rel.length * 0.01
  }
  const pathPos = lower.indexOf(query)
  if (pathPos >= 0) {
    return 3000 - pathPos * 2 - rel.length * 0.05
  }
  const nameFuzzy = subsequenceScore(nameLower, query, name)
  if (nameFuzzy !== null) {
    return 2000 + nameFuzzy - name.length * 0.1 - rel.length * 0.01
  }
  const pathFuzzy = subsequenceScore(lower, query, rel)
  if (pathFuzzy !== null) {
    return 1000 + pathFuzzy - rel.length * 0.01
  }
  return null
}

function rankFiles(files: readonly string[], query: string, limit: number): string[] {
  const q = query.toLowerCase()
  if (!q) return files.slice(0, limit)
  const scored: { file: string; score: number }[] = []
  for (const file of files) {
    const score = scoreMatch(file, q)
    if (score !== null) scored.push({ file, score })
  }
  scored.sort((a, b) => b.score - a.score || a.file.localeCompare(b.file))
  return scored.slice(0, limit).map((x) => x.file)
}

async function listRootFiles(root: string, run: Run): Promise<{ files: string[]; isGit: boolean }> {
  // git is started outside the project: on Windows a git.exe planted in the project folder
  // would otherwise run first. -C points it at the folder; -z with quotePath=false keeps
  // non-ASCII names as they are (by default git prints them as "\344\270\255…").
  const listed = await run(
    'git',
    [
      '-C',
      root,
      '-c',
      'core.fsmonitor=false',
      '-c',
      'core.quotePath=false',
      'ls-files',
      '-z',
      '--cached',
      '--others',
      '--exclude-standard'
    ],
    tmpdir()
  )
  if (listed === null) return { files: walk(root), isGit: false }
  const files: string[] = []
  for (const part of listed.split('\0')) {
    const entry = part.trim().replace(/\\/g, '/')
    if (!isSafeRelativeEntry(entry)) continue
    files.push(entry)
    if (files.length >= WALK_MAX) break
  }
  return { files, isGit: true }
}

interface CacheEntry {
  files: string[]
  fetchedAt: number
  watcher: WatcherLike | null
}

interface InFlightEntry {
  promise: Promise<string[]>
  resetGen: number
  rootGen: number
}

interface RankedCandidate {
  output: string
  rootReal: string
  rel: string
  rootOrder: number
  score: number
}

/**
 * Cached, fuzzy-ranking file index spanning a session's primary directory and Workspace Scope
 * additional directories. Invalidates by TTL and best-effort fs/git watchers; clears all caches
 * and watchers symmetrically on forgetRoots(), reset(), and dispose().
 */
export class FileSearchIndex {
  private readonly run: Run
  private readonly now: () => number
  private readonly ttlMs: number
  private readonly watch: WatchFn
  private readonly maxRoots: number
  private readonly cache = new Map<string, CacheEntry>()
  private readonly inFlight = new Map<string, InFlightEntry>()
  private readonly rootGen = new Map<string, number>()
  private resetGen = 0
  private disposed = false

  constructor(opts: FileSearchIndexOptions = {}) {
    this.run = opts.run ?? defaultRun
    this.now = opts.now ?? Date.now
    this.ttlMs = opts.ttlMs ?? DEFAULT_TTL_MS
    this.watch = opts.watch ?? defaultWatch
    this.maxRoots = opts.maxRoots ?? DEFAULT_MAX_ROOTS
  }

  private bumpRoot(key: string): number {
    const next = (this.rootGen.get(key) ?? 0) + 1
    this.rootGen.set(key, next)
    return next
  }

  private dropEntry(key: string): void {
    const existing = this.cache.get(key)
    if (existing) {
      existing.watcher?.close()
      this.cache.delete(key)
    }
    this.bumpRoot(key)
  }

  private attachWatcher(key: string, rootReal: string, isGit: boolean): WatcherLike | null {
    let target = rootReal
    if (isGit) {
      const gitDir = join(rootReal, '.git')
      try {
        const gitMeta = lstatSync(gitDir)
        if (!gitMeta.isSymbolicLink() && (gitMeta.isDirectory() || gitMeta.isFile())) {
          target = gitDir
          if (gitMeta.isDirectory()) {
            const gitIndex = join(gitDir, 'index')
            try {
              const indexMeta = lstatSync(gitIndex)
              if (!indexMeta.isSymbolicLink() && indexMeta.isFile()) target = gitIndex
            } catch {
              /* fall back to .git directory */
            }
          }
        }
      } catch {
        /* fall back to rootReal */
      }
    }
    return this.watch(target, () => {
      if (!this.disposed) this.dropEntry(key)
    })
  }

  private async getRootFiles(rootReal: string): Promise<string[]> {
    if (this.disposed) return []
    const key = rootKey(rootReal)
    const nowMs = this.now()
    const hit = this.cache.get(key)
    if (hit && nowMs - hit.fetchedAt < this.ttlMs) {
      // LRU refresh
      this.cache.delete(key)
      this.cache.set(key, hit)
      return hit.files
    }
    if (hit) this.dropEntry(key)

    const running = this.inFlight.get(key)
    if (running) return running.promise

    const rGen = this.resetGen
    const kGen = this.rootGen.get(key) ?? 0
    const promise = listRootFiles(rootReal, this.run)
      .then(({ files, isGit }) => {
        const stillValid =
          !this.disposed && rGen === this.resetGen && kGen === (this.rootGen.get(key) ?? 0)
        if (stillValid) {
          if (this.cache.size >= this.maxRoots) {
            const oldestKey = this.cache.keys().next().value
            if (oldestKey !== undefined) this.dropEntry(oldestKey)
          }
          const watcher = this.attachWatcher(key, rootReal, isGit)
          this.cache.set(key, { files, fetchedAt: this.now(), watcher })
        }
        return files
      })
      .finally(() => {
        const cur = this.inFlight.get(key)
        if (cur && cur.promise === promise) this.inFlight.delete(key)
      })

    this.inFlight.set(key, { promise, resetGen: rGen, rootGen: kGen })
    return promise
  }

  async search(cwd: string, query: string, opts: SearchOptions = {}): Promise<string[]> {
    if (this.disposed) return []
    const limit = opts.limit ?? 50
    if (limit <= 0) return []

    let primaryReal: string
    try {
      primaryReal = validateWorkspaceDirectory(cwd)
    } catch {
      return []
    }

    const extraCandidates = normalizeAdditionalDirectories(primaryReal, opts.additionalDirectories)
    const roots: { real: string; isPrimary: boolean }[] = [{ real: primaryReal, isPrimary: true }]
    for (const extra of extraCandidates) {
      try {
        const extraReal = validateWorkspaceDirectory(extra)
        roots.push({ real: extraReal, isPrimary: false })
      } catch {
        // Invalid or symlink/junction extra directory is skipped without breaking primary root.
      }
    }

    const listings = await Promise.all(roots.map((r) => this.getRootFiles(r.real)))
    const q = query.toLowerCase()
    const candidates: RankedCandidate[] = []

    for (let rootOrder = 0; rootOrder < roots.length; rootOrder++) {
      const root = roots[rootOrder]
      const prefix = root.isPrimary ? '' : `${root.real.replace(/\\/g, '/').replace(/\/+$/, '')}/`
      for (const rel of listings[rootOrder]) {
        const score = scoreMatch(rel, q)
        if (score === null) continue
        candidates.push({
          output: prefix + rel,
          rootReal: root.real,
          rel,
          rootOrder,
          score
        })
      }
    }

    if (q) {
      candidates.sort(
        (a, b) => b.score - a.score || a.rootOrder - b.rootOrder || a.output.localeCompare(b.output)
      )
    }

    const out: string[] = []
    const seen = new Set<string>()
    for (const cand of candidates) {
      if (out.length >= limit) break
      if (seen.has(cand.output)) continue
      if (!isContainedRegularFile(cand.rootReal, cand.rel)) continue
      seen.add(cand.output)
      out.push(cand.output)
    }
    return out
  }

  forgetRoots(roots: readonly string[], activeRoots: readonly string[] = []): void {
    const active = new Set(activeRoots.map(rootKey))
    for (const root of roots) {
      const key = rootKey(root)
      if (active.has(key)) continue
      this.dropEntry(key)
      this.inFlight.delete(key)
    }
  }

  reset(): void {
    this.resetGen++
    for (const entry of this.cache.values()) entry.watcher?.close()
    this.cache.clear()
    this.inFlight.clear()
    this.rootGen.clear()
  }

  dispose(): void {
    this.disposed = true
    this.reset()
  }
}

/**
 * Files for an `@` reference: in a git repo `git ls-files` (tracked + untracked, honouring
 * .gitignore), otherwise a bounded walk. Case-insensitive fuzzy match; exact filename matches
 * first, then path matches, then fuzzy filename and fuzzy path matches.
 */
export async function searchFiles(
  cwd: string,
  query: string,
  limit = 50,
  run: Run = defaultRun
): Promise<string[]> {
  if (run === defaultRun) {
    const idx = new FileSearchIndex()
    try {
      return await idx.search(cwd, query, { limit })
    } finally {
      idx.dispose()
    }
  }
  const { files } = await listRootFiles(cwd, run)
  return rankFiles(files, query, limit)
}
