import { randomUUID } from 'node:crypto'
import * as fs from 'node:fs'
import { dirname, isAbsolute, relative } from 'node:path'
import { normalizeCwd } from '../shared/paths'
import { retryFileOp } from './file-retry'

const MAX_STORE_BYTES = 1024 * 1024
const MAX_SESSIONS = 500
const MAX_KEY_LENGTH = 256
export const MAX_ADDITIONAL_DIRS = 32
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const WINDOWS_DRIVE_RE = /^[A-Za-z]:\\/
const DEVICE_PREFIX_RE = /^\\\\[.?]\\/

export const WORKSPACE_SCOPE_UNREADABLE = 'WORKSPACE_SCOPE_UNREADABLE'

export interface WorkspaceScopeStoreIo {
  existsSync?: (p: string) => boolean
  statSync?: (p: string) => { size: number }
  readFileSync: (p: string, enc: BufferEncoding) => string
  writeFileSync: (p: string, data: string, enc: BufferEncoding) => void
  renameSync: (from: string, to: string) => void
  mkdirSync: (p: string, o: { recursive: true }) => unknown
}

const realIo: WorkspaceScopeStoreIo = {
  statSync: (p) => fs.statSync(p),
  readFileSync: (p, enc) => fs.readFileSync(p, enc),
  writeFileSync: (p, d, enc) => fs.writeFileSync(p, d, enc),
  renameSync: fs.renameSync,
  mkdirSync: fs.mkdirSync
}

function emptyRecord(): Record<string, string[]> {
  return Object.create(null) as Record<string, string[]>
}

function isValidSessionKey(id: unknown): id is string {
  return (
    typeof id === 'string' &&
    id.length > 0 &&
    id.length <= MAX_KEY_LENGTH &&
    !FORBIDDEN_KEYS.has(id)
  )
}

function dirComparisonKey(normalized: string): string {
  return process.platform === 'win32' || WINDOWS_DRIVE_RE.test(normalized)
    ? normalized.toLowerCase()
    : normalized
}

function isAbsoluteDir(normalized: string): boolean {
  return (
    normalized.length > 0 &&
    !/[\0\r\n]/.test(normalized) &&
    !DEVICE_PREFIX_RE.test(normalized) &&
    (isAbsolute(normalized) || WINDOWS_DRIVE_RE.test(normalized))
  )
}

/**
 * Pure normalization: normalizes slashes/trailing separators, rejects empty/relative/control
 * entries, deduplicates case-insensitively on Windows paths, and excludes primary `cwd`.
 */
export function normalizeAdditionalDirectories(cwd: string, dirs?: readonly string[]): string[] {
  if (!dirs || dirs.length === 0) return []
  const seen = new Set<string>()
  const primary = cwd.trim() ? normalizeCwd(cwd.trim()) : ''
  if (primary) seen.add(dirComparisonKey(primary))
  const out: string[] = []
  for (const raw of dirs) {
    if (typeof raw !== 'string') continue
    const trimmed = raw.trim()
    if (!trimmed || /[\0\r\n]/.test(trimmed)) continue
    const normalized = normalizeCwd(trimmed)
    if (!isAbsoluteDir(normalized)) continue
    const key = dirComparisonKey(normalized)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(normalized)
    if (out.length >= MAX_ADDITIONAL_DIRS) break
  }
  return out
}

/**
 * Strictly validates that a directory exists, is absolute, is not a symlink or junction,
 * and resolves cleanly without escaping through a link. Returns the canonical normalized path.
 */
export function validateWorkspaceDirectory(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('WORKSPACE_DIR_INVALID')
  const trimmed = raw.trim()
  if (!trimmed || /[\0\r\n]/.test(trimmed)) throw new Error('WORKSPACE_DIR_INVALID')
  const normalized = normalizeCwd(trimmed)
  if (!isAbsoluteDir(normalized)) throw new Error('WORKSPACE_DIR_INVALID')
  try {
    const meta = fs.lstatSync(normalized)
    if (!meta.isDirectory() || meta.isSymbolicLink()) throw new Error('WORKSPACE_DIR_INVALID')
    const real = fs.realpathSync(normalized)
    if (relative(normalized, real) !== '') throw new Error('WORKSPACE_DIR_INVALID')
    return normalizeCwd(real)
  } catch {
    throw new Error('WORKSPACE_DIR_INVALID')
  }
}

function sanitizeDirList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return normalizeAdditionalDirectories(
    '',
    raw.filter((item): item is string => typeof item === 'string')
  )
}

function boundSessions(sessions: Record<string, string[]>): Record<string, string[]> {
  const keys = Object.keys(sessions)
  if (keys.length <= MAX_SESSIONS) return sessions
  const out = emptyRecord()
  for (const key of keys.slice(-MAX_SESSIONS)) out[key] = sessions[key]
  return out
}

/**
 * Atomic JSON store persisting per-session Workspace Scope additional directories.
 * Never overwrites unreadable/locked files; backs up corrupt JSON before recovering.
 */
export class WorkspaceScopeStore {
  private sessions: Record<string, string[]> = emptyRecord()
  private readonly io: WorkspaceScopeStoreIo
  private unreadable = false

  constructor(
    private readonly filePath?: string,
    io: Partial<WorkspaceScopeStoreIo> = {}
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

  ids(): string[] {
    return Object.keys(this.sessions)
  }

  get(sessionId: string): string[] {
    if (!isValidSessionKey(sessionId) || !Object.hasOwn(this.sessions, sessionId)) return []
    return [...this.sessions[sessionId]]
  }

  set(sessionId: string, dirs: readonly string[]): string[] {
    const clean = sanitizeDirList(dirs)
    if (!isValidSessionKey(sessionId)) return []
    const next = emptyRecord()
    Object.assign(next, this.sessions)
    if (clean.length > 0) next[sessionId] = clean
    else delete next[sessionId]
    this.commit(boundSessions(next))
    return [...clean]
  }

  removeSession(sessionId: string): boolean {
    if (!isValidSessionKey(sessionId) || !Object.hasOwn(this.sessions, sessionId)) return false
    const next = emptyRecord()
    Object.assign(next, this.sessions)
    delete next[sessionId]
    this.commit(next)
    return true
  }

  private readDisk(): Record<string, string[]> | 'unreadable' {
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
      const out = emptyRecord()
      for (const [id, val] of Object.entries(sessionsObj as Record<string, unknown>)) {
        if (!isValidSessionKey(id)) continue
        const clean = sanitizeDirList(val)
        if (clean.length > 0) out[id] = clean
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

  private commit(next: Record<string, string[]>): void {
    let toWrite = next
    if (this.filePath) {
      if (this.unreadable) {
        const disk = this.readDisk()
        if (disk === 'unreadable') throw new Error(WORKSPACE_SCOPE_UNREADABLE)
        const merged = emptyRecord()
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
