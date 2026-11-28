import * as fs from 'node:fs'
import { dirname, win32 } from 'node:path'
import { normalizeAgyPath, normalizeCwd } from '../../shared/paths'
import type { HostBroadcast } from '../../shared/ipc-contract'
import type {
  BranchList,
  ChangesSummary,
  DiffRequest,
  DiffResult,
  PrInfo,
  WorktreeRecord
} from '../../shared/git-types'
import { changesSummary as realChangesSummary, computeDiff as realComputeDiff } from './changes'
import { listBranches, repoState } from './repo-info'
import { GitError, validateBranch } from './run-git'

/** IPC methods served by GitService (see index.ts dispatch). */
export const GIT_METHODS = [
  'gitChanges',
  'gitDiff',
  'gitBranches',
  'gitSetCompare',
  'revealPath',
  'openPath'
] as const
export type GitMethod = (typeof GIT_METHODS)[number]
export const isGitMethod = (m: string): m is GitMethod =>
  (GIT_METHODS as readonly string[]).includes(m)

interface SessionGit {
  compare?: string
  prs: PrInfo[]
}

/** Executable and script types that openPath must never launch (Ruling R6). */
const EXECUTABLE_EXT = new Set(
  '.exe .com .bat .cmd .ps1 .psm1 .vbs .vbe .js .jse .wsf .wsh .msi .msp .scr .lnk .url .hta .cpl .reg .jar .appref-ms .pif .msc .chm .application .gadget .inf .sct .ws .wsc .scf'.split(
    ' '
  )
)

/** Lower-cased comparison key of a folder reported by agy (may be percent-encoded or `/E:/x`). */
function folderKey(p: string): string | null {
  const n = normalizeAgyPath(normalizeCwd(p))
  if (!/^[A-Za-z]:[\\/]|^\\\\/.test(n)) return null
  return win32
    .resolve(n)
    .replace(/[\\/]+$/, '')
    .toLowerCase()
}

/**
 * A renderer-supplied path, taken literally (no percent-decoding): it must start with a drive
 * letter or be UNC. Resolved once; that resolved path is what gets checked and handed to the shell.
 */
function resolveUserPath(p: unknown): string {
  if (typeof p !== 'string' || !/^[A-Za-z]:[\\/]|^\\\\[^\\/]/.test(p) || p.includes('\0'))
    throw new GitError('denied', 'path must be absolute')
  return win32.resolve(p)
}

/** Session ids and cwds come from the renderer: plain non-empty strings only. */
function checkIds(sessionId: unknown, cwd: unknown = 'x'): void {
  if (typeof sessionId !== 'string' || sessionId === '' || typeof cwd !== 'string')
    throw new GitError('denied', 'invalid session')
}

function isInside(path: string, folder: string): boolean {
  return path === folder || path.startsWith(folder.endsWith('\\') ? folder : folder + '\\')
}

/**
 * Git features for the renderer: changes, diff and branches per session, the per-session
 * compare branch (persisted), and reveal/open limited to folders of known sessions.
 */
export class GitService {
  private sessions = new Map<string, SessionGit>()
  /** sessionId -> cwd, from noteSession (in memory only; agy lists sessions with their cwd). */
  private cwds = new Map<string, string>()
  private inflight = new Map<string, Promise<unknown>>()

  constructor(
    private readonly d: {
      file: string
      broadcast: (e: HostBroadcast) => void
      shell: { showItemInFolder(p: string): void; openPath(p: string): Promise<string> }
      worktrees?: { byCwd(cwd: string): WorktreeRecord | undefined }
      /** Overridable for tests. */
      changesSummary?: typeof realChangesSummary
      computeDiff?: typeof realComputeDiff
    }
  ) {
    try {
      const parsed = JSON.parse(fs.readFileSync(d.file, 'utf8'))
      if (parsed && typeof parsed === 'object' && parsed.sessions) {
        for (const [id, v] of Object.entries(parsed.sessions as Record<string, unknown>)) {
          if (!id || !v || typeof v !== 'object') continue
          const s = v as { compare?: unknown; prs?: unknown }
          this.sessions.set(id, {
            ...(typeof s.compare === 'string' ? { compare: s.compare } : {}),
            prs: Array.isArray(s.prs) ? (s.prs as PrInfo[]) : []
          })
        }
      }
    } catch {
      /* missing or corrupt: start empty; the file is only rewritten on the next change */
    }
  }

  noteSession(sessionId: string, cwd: string): void {
    this.cwds.set(sessionId, cwd)
  }

  private persist(): void {
    fs.mkdirSync(dirname(this.d.file), { recursive: true })
    const tmp = `${this.d.file}.tmp`
    fs.writeFileSync(
      tmp,
      JSON.stringify({ version: 1, sessions: Object.fromEntries(this.sessions) }),
      'utf8'
    )
    fs.renameSync(tmp, this.d.file)
  }

  private compareFor(sessionId: string, cwd: string): string | null {
    return (
      this.sessions.get(sessionId)?.compare ?? this.d.worktrees?.byCwd(cwd)?.sourceBranch ?? null
    )
  }

  /** Concurrent identical calls share one computation. */
  private shared<T>(key: string, run: () => Promise<T>): Promise<T> {
    const hit = this.inflight.get(key)
    if (hit) return hit as Promise<T>
    const p = run().finally(() => this.inflight.delete(key))
    this.inflight.set(key, p)
    return p
  }

  async gitChanges(sessionId: string, cwd: string): Promise<ChangesSummary> {
    checkIds(sessionId, cwd)
    const compare = this.compareFor(sessionId, cwd)
    return this.shared(`c\0${sessionId}\0${cwd}\0${compare}`, () =>
      (this.d.changesSummary ?? realChangesSummary)(cwd, compare)
    )
  }

  async gitDiff(sessionId: string, cwd: string, req: DiffRequest): Promise<DiffResult> {
    checkIds(sessionId, cwd)
    const compare = this.compareFor(sessionId, cwd)
    return this.shared(`d\0${sessionId}\0${cwd}\0${compare}\0${JSON.stringify(req)}`, () =>
      (this.d.computeDiff ?? realComputeDiff)(cwd, compare, req)
    )
  }

  async gitBranches(cwd: string): Promise<BranchList> {
    const state = await repoState(cwd)
    if (state.kind !== 'repo') return { defaultBranch: null, local: [], remote: [] }
    return listBranches(state.root)
  }

  async gitSetCompare(sessionId: string, branch: string | null): Promise<void> {
    checkIds(sessionId)
    const cleared = branch === null
    if (!cleared && typeof branch !== 'string') throw new GitError('denied', 'invalid branch')
    const name = cleared ? null : validateBranch(branch)
    const cur = this.sessions.get(sessionId) ?? { prs: [] }
    if (name === null) delete cur.compare
    else cur.compare = name
    this.sessions.set(sessionId, cur)
    this.persist()
  }

  /** The resolved path, once it is inside the cwd or repo root of a session we know. */
  private async assertKnown(path: unknown): Promise<string> {
    const full = resolveUserPath(path)
    const p = full.toLowerCase()
    for (const cwd of new Set(this.cwds.values())) {
      const c = folderKey(cwd)
      if (c && isInside(p, c)) return full
      try {
        const st = await repoState(cwd)
        if (st.kind === 'repo') {
          const r = folderKey(st.root)
          if (r && isInside(p, r)) return full
        }
      } catch {
        /* unreadable repo: only the cwd check applies */
      }
    }
    throw new GitError('denied', 'path is outside the known folders')
  }

  async revealPath(path: string): Promise<void> {
    this.d.shell.showItemInFolder(await this.assertKnown(path))
  }

  async openPath(path: string): Promise<void> {
    const full = await this.assertKnown(path)
    // Windows drops trailing dots/spaces and treats `:` as an alternate stream when opening, so
    // those names can hide an executable extension from the check.
    const base = win32.basename(full)
    if (
      /[. ]$/.test(base) ||
      base.includes(':') ||
      EXECUTABLE_EXT.has(win32.extname(base).toLowerCase())
    ) {
      this.d.shell.showItemInFolder(full) // never launch programs or scripts
      return
    }
    const err = await this.d.shell.openPath(full)
    if (err) throw new GitError('failed', err)
  }
}
