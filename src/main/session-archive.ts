import type { HostBroadcast } from '../shared/ipc-contract'
import type { ArchivedSessions } from './session-catalog'

export const ARCHIVE_METHODS = ['archiveSession', 'unarchiveSession'] as const
export type ArchiveMethod = (typeof ARCHIVE_METHODS)[number]
export const isArchiveMethod = (m: string): m is ArchiveMethod =>
  (ARCHIVE_METHODS as readonly string[]).includes(m)

export interface SessionArchiveDeps {
  store: ArchivedSessions
  broadcast: (e: HostBroadcast) => void
  /** The live session manager, if agy is up (no manager: nothing can be running). */
  manager: () => { isRunning(id: string): boolean } | null
  now?: () => number
  /** Worktree sessions: the change check at archive time and the bookkeeping the cleanup reads. */
  worktrees?: {
    archiveCheck(id: string): Promise<{ dirty: number; fingerprint: string | null } | null>
    recordArchive(id: string, at: number, confirmed: string | null): void
    recordUnarchive(id: string): void
    assertNotRemoving(id: string): void
  }
}

/**
 * Archiving only hides a session in this app's sidebar; agy's own data is never touched.
 * A worktree session with uncommitted changes needs `force` (the user agreed to lose them).
 */
export class SessionArchive {
  constructor(private deps: SessionArchiveDeps) {}

  async archiveSession(
    sessionId: string,
    o: { force?: boolean; fingerprint?: string | null } = {}
  ): Promise<
    | { ok: true }
    | { ok: false; reason: 'running' }
    | { ok: false; reason: 'dirty'; files: number; fingerprint: string | null }
  > {
    assertId(sessionId)
    if (this.deps.manager()?.isRunning(sessionId)) return { ok: false, reason: 'running' }
    const check = (await this.deps.worktrees?.archiveCheck(sessionId)) ?? null
    const dirty = check !== null && check.dirty !== 0 // -1: could not be read
    // The user confirmed what the dialog showed: if the changes moved on since, ask again.
    const moved = o?.fingerprint !== undefined && o.fingerprint !== check?.fingerprint
    if (dirty && (o?.force !== true || moved))
      return { ok: false, reason: 'dirty', files: check.dirty, fingerprint: check.fingerprint }
    const at = (this.deps.now ?? Date.now)()
    this.deps.store.set(sessionId, at)
    this.deps.worktrees?.recordArchive(sessionId, at, dirty ? check.fingerprint : null)
    this.deps.broadcast({ type: 'sessions' })
    return { ok: true }
  }

  async unarchiveSession(sessionId: string): Promise<void> {
    assertId(sessionId)
    this.deps.worktrees?.assertNotRemoving(sessionId)
    this.deps.store.delete(sessionId)
    this.deps.worktrees?.recordUnarchive(sessionId)
    this.deps.broadcast({ type: 'sessions' })
  }
}

function assertId(id: unknown): asserts id is string {
  if (typeof id !== 'string' || !id) throw new Error('invalid session id')
}
