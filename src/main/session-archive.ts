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
}

/**
 * Archiving only hides a session in this app's sidebar; agy's own data is never touched.
 * Worktree checks come with the worktree tasks.
 */
export class SessionArchive {
  constructor(private deps: SessionArchiveDeps) {}

  async archiveSession(
    sessionId: string
  ): Promise<{ ok: true } | { ok: false; reason: 'running' }> {
    assertId(sessionId)
    if (this.deps.manager()?.isRunning(sessionId)) return { ok: false, reason: 'running' }
    this.deps.store.set(sessionId, (this.deps.now ?? Date.now)())
    this.deps.broadcast({ type: 'sessions' })
    return { ok: true }
  }

  async unarchiveSession(sessionId: string): Promise<void> {
    assertId(sessionId)
    this.deps.store.delete(sessionId)
    this.deps.broadcast({ type: 'sessions' })
  }
}

function assertId(id: unknown): asserts id is string {
  if (typeof id !== 'string' || !id) throw new Error('invalid session id')
}
