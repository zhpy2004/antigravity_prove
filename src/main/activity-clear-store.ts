import { randomUUID } from 'node:crypto'
import * as fs from 'node:fs'
import { dirname } from 'node:path'
import type { ActivityItem } from '../shared/activity'
import { retryFileOp } from './file-retry'

const MAX_SESSIONS = 100
const MAX_DISMISSED_PER_SESSION = 128
const MAX_KEY_LENGTH = 256
const MAX_STORE_BYTES = 1024 * 1024
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

export const ACTIVITY_WATERMARK_UNREADABLE = 'ACTIVITY_WATERMARK_UNREADABLE'

export function isValidActivityItemId(id: unknown): id is string {
  return (
    typeof id === 'string' &&
    id.length > 0 &&
    id.length <= MAX_KEY_LENGTH &&
    !FORBIDDEN_KEYS.has(id)
  )
}

function isValidKey(id: unknown): id is string {
  return isValidActivityItemId(id)
}

function emptyRecord<T>(): Record<string, T> {
  return Object.create(null) as Record<string, T>
}

export interface ActivityClearStoreIo {
  existsSync?: (p: string) => boolean
  statSync?: (p: string) => { size: number }
  readFileSync: (p: string, enc: BufferEncoding) => string
  writeFileSync: (p: string, data: string, enc: BufferEncoding) => void
  renameSync: (from: string, to: string) => void
  mkdirSync: (p: string, o: { recursive: true }) => unknown
}

const realIo: ActivityClearStoreIo = {
  statSync: (p) => fs.statSync(p),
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
    if (!isValidKey(id) || typeof val !== 'number' || !Number.isFinite(val) || val < 0) continue
    if (clearedBefore > 0 && val > 0 && val <= clearedBefore) continue
    kept.push([id, val])
  }
  if (!kept.length) return undefined
  if (kept.length > MAX_DISMISSED_PER_SESSION) {
    kept.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    kept.length = MAX_DISMISSED_PER_SESSION
  }
  const out = emptyRecord<number>()
  for (const [id, val] of kept) out[id] = val
  return out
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
  const out = emptyRecord<SessionClearEntry>()
  for (const [id, entry] of entries.slice(0, MAX_SESSIONS)) out[id] = entry
  return out
}

function sameDismissed(
  a: Record<string, number> | undefined,
  b: Record<string, number> | undefined
): boolean {
  if (!a && !b) return true
  if (!a || !b) return false
  const keysA = Object.keys(a)
  const keysB = Object.keys(b)
  if (keysA.length !== keysB.length) return false
  for (const key of keysA) {
    if (!Object.hasOwn(b, key) || b[key] !== a[key]) return false
  }
  return true
}

/**
 * Compact, strictly bounded per-session watermark store for clearing completed Activity items.
 * Never modifies or deletes any files inside agy Core's brain directories.
 * Follows the PromptQueue unreadable-file rule: if the file exists but cannot be read,
 * nothing is overwritten until it can be read again and merged.
 */
export class ActivityClearStore {
  private sessions: Record<string, SessionClearEntry> = emptyRecord()
  private readonly io: ActivityClearStoreIo
  private unreadable = false

  constructor(
    private readonly filePath?: string,
    io: Partial<ActivityClearStoreIo> = {}
  ) {
    this.io = {
      ...realIo,
      ...io,
      statSync: io.statSync ?? (io.readFileSync ? undefined : realIo.statSync)
    }
    this.load()
  }

  private load(): void {
    this.sessions = emptyRecord()
    this.unreadable = false
    if (!this.filePath) return
    const disk = this.readDisk()
    if (disk === 'unreadable') this.unreadable = true
    else this.sessions = disk
  }

  filterCompleted(sessionId: string, completed: ActivityItem[]): ActivityItem[] {
    if (!isValidKey(sessionId) || !Object.hasOwn(this.sessions, sessionId)) return completed
    const entry = this.sessions[sessionId]
    return completed.filter((item) => {
      if (item.status === 'running') return true
      const stamp = activityItemTimestamp(item)
      if (entry.clearedBefore > 0 && stamp > 0 && stamp <= entry.clearedBefore) return false
      if (entry.dismissed && Object.hasOwn(entry.dismissed, item.id)) {
        const dismissedAt = entry.dismissed[item.id]
        if (stamp <= dismissedAt) return false
      }
      return true
    })
  }

  clearAll(sessionId: string, completed: ActivityItem[], now = Date.now()): boolean {
    if (!isValidKey(sessionId) || completed.length === 0) return false
    const prev = Object.hasOwn(this.sessions, sessionId) ? this.sessions[sessionId] : undefined
    const prevWatermark = prev?.clearedBefore ?? 0
    const maxStamp = completed.reduce((max, item) => Math.max(max, activityItemTimestamp(item)), 0)
    const nextWatermark = Math.max(prevWatermark, maxStamp)
    const rawDismissed = emptyRecord<number>()
    if (prev?.dismissed) {
      for (const [id, val] of Object.entries(prev.dismissed)) {
        if (val === 0) rawDismissed[id] = 0
      }
    }
    for (const item of completed) {
      if (activityItemTimestamp(item) === 0 && isValidKey(item.id)) rawDismissed[item.id] = 0
    }
    const nextDismissed = sanitizeDismissed(rawDismissed, nextWatermark)
    if (
      prev &&
      prev.clearedBefore === nextWatermark &&
      sameDismissed(prev.dismissed, nextDismissed)
    ) {
      return false
    }
    const next = emptyRecord<SessionClearEntry>()
    Object.assign(next, this.sessions)
    next[sessionId] = {
      clearedBefore: nextWatermark,
      ...(nextDismissed ? { dismissed: nextDismissed } : {}),
      updatedAt: now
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
    if (!isValidKey(sessionId) || !isValidActivityItemId(itemId)) return false
    if (running.some((item) => item.id === itemId)) return false
    const target = completed.find((item) => item.id === itemId)
    if (!target || target.status === 'running') return false
    const stamp = activityItemTimestamp(target)
    const prev = Object.hasOwn(this.sessions, sessionId) ? this.sessions[sessionId] : undefined
    const clearedBefore = prev?.clearedBefore ?? 0
    if (clearedBefore > 0 && stamp > 0 && stamp <= clearedBefore) return false
    const prevDismissed = prev?.dismissed ?? emptyRecord<number>()
    if (Object.hasOwn(prevDismissed, itemId) && stamp <= prevDismissed[itemId]) return false
    const mergedDismissed = emptyRecord<number>()
    Object.assign(mergedDismissed, prevDismissed)
    mergedDismissed[itemId] = stamp
    const dismissed = sanitizeDismissed(mergedDismissed, clearedBefore)
    const next = emptyRecord<SessionClearEntry>()
    Object.assign(next, this.sessions)
    next[sessionId] = {
      clearedBefore,
      ...(dismissed ? { dismissed } : {}),
      updatedAt: now
    }
    this.commit(boundSessions(next))
    return true
  }

  removeSession(sessionId: string): boolean {
    if (!isValidKey(sessionId) || !Object.hasOwn(this.sessions, sessionId)) return false
    const next = emptyRecord<SessionClearEntry>()
    Object.assign(next, this.sessions)
    delete next[sessionId]
    this.commit(next)
    return true
  }

  pruneSessions(keepIds: ReadonlySet<string>): number {
    const next = emptyRecord<SessionClearEntry>()
    let removed = 0
    for (const [id, entry] of Object.entries(this.sessions)) {
      if (keepIds.has(id)) next[id] = entry
      else removed++
    }
    if (removed > 0) this.commit(next)
    return removed
  }

  private readDisk(): Record<string, SessionClearEntry> | 'unreadable' {
    if (!this.filePath) return emptyRecord()
    if (this.io.statSync) {
      try {
        const meta = this.io.statSync(this.filePath)
        if (meta.size > MAX_STORE_BYTES) return 'unreadable'
      } catch (e) {
        return (e as NodeJS.ErrnoException)?.code === 'ENOENT' ? emptyRecord() : 'unreadable'
      }
    }
    let raw: string
    try {
      raw = retryFileOp(() => this.io.readFileSync(this.filePath!, 'utf8'))
    } catch (e) {
      return (e as NodeJS.ErrnoException)?.code === 'ENOENT' ? emptyRecord() : 'unreadable'
    }
    try {
      const parsed: unknown = JSON.parse(raw)
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        Array.isArray(parsed) ||
        !Object.hasOwn(parsed, 'sessions')
      ) {
        throw new Error('bad shape')
      }
      const sessionsObj = (parsed as Record<string, unknown>).sessions
      if (!sessionsObj || typeof sessionsObj !== 'object' || Array.isArray(sessionsObj)) {
        throw new Error('bad shape')
      }
      const out = emptyRecord<SessionClearEntry>()
      for (const [id, val] of Object.entries(sessionsObj as Record<string, unknown>)) {
        if (!isValidKey(id)) continue
        const clean = sanitizeEntry(val)
        if (clean) out[id] = clean
      }
      return boundSessions(out)
    } catch {
      try {
        retryFileOp(() =>
          this.io.renameSync(this.filePath!, `${this.filePath}.corrupt-${Date.now()}`)
        )
      } catch {
        return 'unreadable'
      }
      return emptyRecord()
    }
  }

  private commit(next: Record<string, SessionClearEntry>): void {
    let toWrite = next
    if (this.filePath) {
      if (this.unreadable) {
        const disk = this.readDisk()
        if (disk === 'unreadable') {
          throw new Error(ACTIVITY_WATERMARK_UNREADABLE)
        }
        const merged = emptyRecord<SessionClearEntry>()
        Object.assign(merged, disk, next)
        toWrite = boundSessions(merged)
      }
      this.io.mkdirSync(dirname(this.filePath), { recursive: true })
      const tmp = `${this.filePath}.${process.pid}.${randomUUID()}.tmp`
      retryFileOp(() =>
        this.io.writeFileSync(tmp, JSON.stringify({ version: 1, sessions: toWrite }), 'utf8')
      )
      retryFileOp(() => this.io.renameSync(tmp, this.filePath!))
    }
    this.sessions = toWrite
    this.unreadable = false
  }
}
