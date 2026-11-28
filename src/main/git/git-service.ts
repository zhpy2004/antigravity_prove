import * as fs from 'node:fs'
import { dirname, isAbsolute, resolve } from 'node:path'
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
import { GitError } from './run-git'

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

/** Case-insensitive, separator-normalized absolute path; null when not absolute or it climbs with `..`. */
function canonical(p: unknown): string | null {
  if (typeof p !== 'string' || p === '') return null
  const n = normalizeAgyPath(normalizeCwd(p))
  if (!isAbsolute(n)) return null
  if (n.split(/[\\/]/).includes('..')) return null
  return resolve(n)
    .replace(/[\\/]+$/, '')
    .toLowerCase()
}

function isInside(path: string, folder: string): boolean {
  return path === folder || path.startsWith(folder.endsWith('\\') ? folder : folder + '\\')
}

/**
 * Git features for the renderer: changes, diff and branches per session, the per-session
 * compare branch (persisted), and reveal/open limited to folders of known sessions.
 */
export class GitService {
  private sessions: Record<string, SessionGit> = {}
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
          if (!v || typeof v !== 'object') continue
          const s = v as { compare?: unknown; prs?: unknown }
          this.sessions[id] = {
            ...(typeof s.compare === 'string' ? { compare: s.compare } : {}),
            prs: Array.isArray(s.prs) ? (s.prs as PrInfo[]) : []
          }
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
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, sessions: this.sessions }), 'utf8')
    fs.renameSync(tmp, this.d.file)
  }

  private compareFor(sessionId: string, cwd: string): string | null {
    return this.sessions[sessionId]?.compare ?? this.d.worktrees?.byCwd(cwd)?.sourceBranch ?? null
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
    const compare = this.compareFor(sessionId, cwd)
    return this.shared(`c\0${sessionId}\0${cwd}\0${compare}`, () =>
      (this.d.changesSummary ?? realChangesSummary)(cwd, compare)
    )
  }

  async gitDiff(sessionId: string, cwd: string, req: DiffRequest): Promise<DiffResult> {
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
    const cur = this.sessions[sessionId] ?? { prs: [] }
    if (branch === null || branch === '') delete cur.compare
    else cur.compare = branch
    this.sessions[sessionId] = cur
    this.persist()
  }

  /** The path must be absolute and inside the cwd or repo root of a session we know. */
  private async assertKnown(path: unknown): Promise<string> {
    const p = canonical(path)
    if (!p) throw new GitError('denied', 'path must be absolute')
    for (const cwd of new Set(this.cwds.values())) {
      const c = canonical(cwd)
      if (c && isInside(p, c)) return p
      try {
        const st = await repoState(cwd)
        if (st.kind === 'repo') {
          const r = canonical(st.root)
          if (r && isInside(p, r)) return p
        }
      } catch {
        /* unreadable repo: only the cwd check applies */
      }
    }
    throw new GitError('denied', 'path is outside the known folders')
  }

  async revealPath(path: string): Promise<void> {
    await this.assertKnown(path)
    this.d.shell.showItemInFolder(path)
  }

  async openPath(path: string): Promise<void> {
    await this.assertKnown(path)
    const err = await this.d.shell.openPath(path)
    if (err) throw new GitError('failed', err)
  }
}
