import * as fs from 'node:fs'
import { dirname } from 'node:path'
import type { ActivityItem } from '../shared/activity'
import { retryFileOp } from './file-retry'

const MAX_SESSIONS = 100
const MAX_DISMISSED_PER_SESSION = 128

export interface ActivityClearStoreIo {
  existsSync: (p: string) => boolean
  readFileSync: (p: string, enc: BufferEncoding) => string
  writeFileSync: (p: string, data: string, enc: BufferEncoding) => void
  renameSync: (from: string, to: string) => void
  mkdirSync: (p: string, o: { recursive: true }) => unknown
}

const realIo: ActivityClearStoreIo = {
  existsSync: fs.existsSync,
  readFileSync: (p, enc) => fs.readFileSync(p, enc),
  writeFileSync: (p, d, enc) => fs.writeFileSync(p, d, enc),
  renameSync: fs.renameSync,
  mkdirSync: fs.mkdirSync
}

export interface SessionClearEntry {
  clearedBefore: number
  dismissed?: Record<string, number>
  updatedAt: number
}

export function activityItemTimestamp(item: ActivityItem): number {
  if (
    typeof item.finishedAt === 'number' &&
    Number.isFinite(item.finishedAt) &&
    item.finishedAt > 0
  ) {
    return item.finishedAt
  }
  if (typeof item.startedAt === 'number' && Number.isFinite(item.startedAt) && item.startedAt > 0) {
    return item.startedAt
  }
  return 0
}

function sanitizeDismissed(
  raw: unknown,
  clearedBefore: number
): Record<string, number> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const kept: [string, number][] = []
  for (const [id, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!id || typeof val !== 'number' || !Number.isFinite(val) || val < 0) continue
    if (clearedBefore > 0 && val <= clearedBefore) continue
    kept.push([id, val])
  }
  if (!kept.length) return undefined
  if (kept.length > MAX_DISMISSED_PER_SESSION) {
    kept.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    kept.length = MAX_DISMISSED_PER_SESSION
  }
  return Object.fromEntries(kept)
}

function sanitizeEntry(raw: unknown): SessionClearEntry | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const obj = raw as Record<string, unknown>
  const clearedBefore =
    typeof obj.clearedBefore === 'number' &&
    Number.isFinite(obj.clearedBefore) &&
    obj.clearedBefore >= 0
      ? obj.clearedBefore
      : 0
  const updatedAt =
    typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) && obj.updatedAt >= 0
      ? obj.updatedAt
      : 0
  const dismissed = sanitizeDismissed(obj.dismissed, clearedBefore)
  if (clearedBefore === 0 && !dismissed) return null
  return {
    clearedBefore,
    ...(dismissed ? { dismissed } : {}),
    updatedAt
  }
}

function boundSessions(
  sessions: Record<string, SessionClearEntry>
): Record<string, SessionClearEntry> {
  const entries = Object.entries(sessions)
  if (entries.length <= MAX_SESSIONS) return sessions
  entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt || a[0].localeCompare(b[0]))
  return Object.fromEntries(entries.slice(0, MAX_SESSIONS))
}

/**
 * Compact, strictly bounded per-session watermark store for clearing completed Activity items.
 * Never modifies or deletes any files inside agy Core's brain directories.
 * Follows the PromptQueue unreadable-file rule: if the file exists but cannot be read,
 * nothing is overwritten until it can be read again and merged.
 */
export class ActivityClearStore {
  private sessions: Record<string, SessionClearEntry> = {}
  private readonly io: ActivityClearStoreIo
  private unreadable = false

  constructor(
    private readonly filePath?: string,
    io: Partial<ActivityClearStoreIo> = {}
  ) {
    this.io = { ...realIo, ...io }
    this.load()
  }

  private load(): void {
    this.sessions = {}
    this.unreadable = false
    if (!this.filePath) return
    const disk = this.readDisk()
    if (disk === 'unreadable') this.unreadable = true
    else this.sessions = disk
  }

  filterCompleted(sessionId: string, completed: ActivityItem[]): ActivityItem[] {
    const entry = this.sessions[sessionId]
    if (!entry) return completed
    return completed.filter((item) => {
      if (item.status === 'running') return true
      const stamp = activityItemTimestamp(item)
      if (entry.clearedBefore > 0 && stamp <= entry.clearedBefore) return false
      const dismissedAt = entry.dismissed?.[item.id]
      if (dismissedAt !== undefined && stamp <= dismissedAt) return false
      return true
    })
  }

  clearAll(sessionId: string, completed: ActivityItem[], now = Date.now()): boolean {
    if (!sessionId || completed.length === 0) return false
    const prev = this.sessions[sessionId]
    const prevWatermark = prev?.clearedBefore ?? 0
    const maxStamp = completed.reduce((max, item) => Math.max(max, activityItemTimestamp(item)), 0)
    const nextWatermark = Math.max(prevWatermark, maxStamp > 0 ? maxStamp : 1)
    if (prev && prev.clearedBefore === nextWatermark && !prev.dismissed) return false
    const next: Record<string, SessionClearEntry> = {
      ...this.sessions,
      [sessionId]: { clearedBefore: nextWatermark, updatedAt: now }
    }
    this.commit(boundSessions(next))
    return true
  }

  dismissItem(
    sessionId: string,
    itemId: string,
    running: ActivityItem[],
    completed: ActivityItem[],
    now = Date.now()
  ): boolean {
    if (!sessionId || !itemId) return false
    if (running.some((item) => item.id === itemId)) return false
    const target = completed.find((item) => item.id === itemId)
    if (!target || target.status === 'running') return false
    const stamp = activityItemTimestamp(target)
    const prev = this.sessions[sessionId]
    const clearedBefore = prev?.clearedBefore ?? 0
    if (clearedBefore > 0 && stamp <= clearedBefore) return false
    const prevDismissed = prev?.dismissed ?? {}
    if (prevDismissed[itemId] !== undefined && stamp <= prevDismissed[itemId]) return false
    const dismissed = sanitizeDismissed({ ...prevDismissed, [itemId]: stamp }, clearedBefore)
    const next: Record<string, SessionClearEntry> = {
      ...this.sessions,
      [sessionId]: {
        clearedBefore,
        ...(dismissed ? { dismissed } : {}),
        updatedAt: now
      }
    }
    this.commit(boundSessions(next))
    return true
  }

  removeSession(sessionId: string): boolean {
    if (!Object.hasOwn(this.sessions, sessionId)) return false
    const next = { ...this.sessions }
    delete next[sessionId]
    this.commit(next)
    return true
  }

  pruneSessions(keepIds: ReadonlySet<string>): number {
    const next: Record<string, SessionClearEntry> = {}
    let removed = 0
    for (const [id, entry] of Object.entries(this.sessions)) {
      if (keepIds.has(id)) next[id] = entry
      else removed++
    }
    if (removed > 0) this.commit(next)
    return removed
  }

  private readDisk(): Record<string, SessionClearEntry> | 'unreadable' {
    if (!this.filePath || !this.io.existsSync(this.filePath)) return {}
    let raw: string
    try {
      raw = retryFileOp(() => this.io.readFileSync(this.filePath!, 'utf8'))
    } catch (e) {
      return (e as NodeJS.ErrnoException)?.code === 'ENOENT' ? {} : 'unreadable'
    }
    try {
      const parsed = JSON.parse(raw)
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        !parsed.sessions ||
        Array.isArray(parsed.sessions)
      ) {
        throw new Error('bad shape')
      }
      const out: Record<string, SessionClearEntry> = {}
      for (const [id, val] of Object.entries(parsed.sessions as Record<string, unknown>)) {
        if (!id) continue
        const clean = sanitizeEntry(val)
        if (clean) out[id] = clean
      }
      return boundSessions(out)
    } catch {
      try {
        this.io.renameSync(this.filePath, `${this.filePath}.corrupt-${Date.now()}`)
      } catch {
        /* best effort */
      }
      return {}
    }
  }

  private commit(next: Record<string, SessionClearEntry>): void {
    let toWrite = next
    if (this.filePath) {
      if (this.unreadable) {
        const disk = this.readDisk()
        if (disk === 'unreadable') {
          throw new Error(
            `Cannot read the activity watermark file ${this.filePath}; not saving so it is not overwritten`
          )
        }
        toWrite = boundSessions({ ...disk, ...next })
      }
      this.io.mkdirSync(dirname(this.filePath), { recursive: true })
      const tmp = `${this.filePath}.tmp`
      retryFileOp(() =>
        this.io.writeFileSync(tmp, JSON.stringify({ version: 1, sessions: toWrite }), 'utf8')
      )
      retryFileOp(() => this.io.renameSync(tmp, this.filePath!))
    }
    this.sessions = toWrite
    this.unreadable = false
  }
}
