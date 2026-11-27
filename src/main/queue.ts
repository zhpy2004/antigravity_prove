import * as fs from 'node:fs'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'

import type { Attachment, QueuedPrompt } from '../shared/types'

export type { QueuedPrompt }

/** The fs calls the queue makes; injectable so tests can simulate Windows file locks. */
export interface QueueIo {
  existsSync: (p: string) => boolean
  readFileSync: (p: string, enc: BufferEncoding) => string
  writeFileSync: (p: string, data: string, enc: BufferEncoding) => void
  renameSync: (from: string, to: string) => void
  mkdirSync: (p: string, o: { recursive: true }) => unknown
}
const realIo: QueueIo = {
  existsSync: fs.existsSync,
  readFileSync: (p, enc) => fs.readFileSync(p, enc),
  writeFileSync: (p, d, enc) => fs.writeFileSync(p, d, enc),
  renameSync: fs.renameSync,
  mkdirSync: fs.mkdirSync
}

// Windows: antivirus / the search indexer briefly lock files. Retry those, fail on anything else.
const TRANSIENT = new Set(['EBUSY', 'EPERM', 'EACCES'])
const ATTEMPTS = 5
const sleepSync = (ms: number): void => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}
function retry<T>(fn: () => T): T {
  for (let i = 1; ; i++) {
    try {
      return fn()
    } catch (e) {
      const code = (e as NodeJS.ErrnoException)?.code
      if (i >= ATTEMPTS || !code || !TRANSIENT.has(code)) throw e
      sleepSync(15 * i)
    }
  }
}

const isItem = (x: Partial<QueuedPrompt> | null): x is QueuedPrompt =>
  !!x && typeof x.id === 'string' && typeof x.sessionId === 'string' && typeof x.text === 'string'

/**
 * Pending prompts typed while a turn is running. Persisted as JSON with an atomic
 * tmp-write + rename after every change, so a crash or force-quit keeps them.
 * (Design spec §2.2 says SQLite; M1 uses a JSON file to avoid rebuilding a native
 * module against Electron's ABI on Windows. Same interface.)
 *
 * Every change is all-or-nothing: if it cannot be written, memory is left as it was
 * and the call throws. If the file existed but could not be read at load, nothing is
 * written until it can be read again (and merged), so a locked file is never clobbered.
 */
export class PromptQueue {
  private items: QueuedPrompt[] = []
  private io: QueueIo
  private unreadable = false

  constructor(
    private filePath: string,
    io: Partial<QueueIo> = {}
  ) {
    this.io = { ...realIo, ...io }
  }

  load(): void {
    this.items = []
    this.unreadable = false
    const disk = this.readDisk()
    if (disk === 'unreadable') this.unreadable = true
    else this.items = disk
  }

  list(sessionId: string): QueuedPrompt[] {
    return this.items.filter((i) => i.sessionId === sessionId).map((i) => ({ ...i }))
  }

  enqueue(sessionId: string, text: string, attachments?: Attachment[]): QueuedPrompt {
    const item: QueuedPrompt = {
      id: randomUUID(),
      sessionId,
      text,
      createdAt: Date.now(),
      ...(attachments?.length ? { attachments } : {})
    }
    this.commit([...this.items, item])
    return { ...item }
  }

  edit(id: string, text: string): void {
    this.find(id)
    this.commit(this.items.map((i) => (i.id === id ? { ...i, text } : i)))
  }

  remove(id: string): void {
    const next = this.items.filter((i) => i.id !== id)
    if (next.length !== this.items.length) this.commit(next)
  }

  /** Reorder within the item's own session; toIndex is relative to that session's list. */
  move(id: string, toIndex: number): void {
    const item = this.find(id)
    const sid = item.sessionId
    const mine = this.items.filter((i) => i.sessionId === sid && i.id !== id)
    const at = Math.max(0, Math.min(toIndex, mine.length))
    mine.splice(at, 0, item)
    // Put this session's items back into the slots they occupied, in the new order.
    let k = 0
    this.commit(this.items.map((i) => (i.sessionId === sid ? mine[k++] : i)))
  }

  /** Put an item back at the head of its session (e.g. agy died before running it). */
  unshift(item: QueuedPrompt): void {
    const rest = this.items.filter((i) => i.id !== item.id)
    const idx = rest.findIndex((i) => i.sessionId === item.sessionId)
    const next = [...rest]
    next.splice(idx < 0 ? next.length : idx, 0, { ...item })
    this.commit(next)
  }

  shift(sessionId: string): QueuedPrompt | undefined {
    const idx = this.items.findIndex((i) => i.sessionId === sessionId)
    if (idx < 0) return undefined
    const item = this.items[idx]
    this.commit(this.items.filter((_, i) => i !== idx))
    return { ...item }
  }

  private find(id: string): QueuedPrompt {
    const item = this.items.find((i) => i.id === id)
    if (!item) throw new Error(`Queued prompt not found: ${id}`)
    return item
  }

  /** Items on disk; [] when missing or corrupt (corrupt file is renamed aside). */
  private readDisk(): QueuedPrompt[] | 'unreadable' {
    if (!this.io.existsSync(this.filePath)) return []
    let raw: string
    try {
      raw = retry(() => this.io.readFileSync(this.filePath, 'utf8'))
    } catch (e) {
      return (e as NodeJS.ErrnoException)?.code === 'ENOENT' ? [] : 'unreadable'
    }
    try {
      const parsed = JSON.parse(raw)
      if (!Array.isArray(parsed?.items)) throw new Error('bad shape')
      return (parsed.items as (Partial<QueuedPrompt> | null)[]).filter(isItem)
    } catch {
      try {
        this.io.renameSync(this.filePath, `${this.filePath}.corrupt-${Date.now()}`)
      } catch {
        /* best effort */
      }
      return []
    }
  }

  private commit(next: QueuedPrompt[]): void {
    let toWrite = next
    if (this.unreadable) {
      const disk = this.readDisk()
      if (disk === 'unreadable') {
        throw new Error(
          `Cannot read the queue file ${this.filePath}; not saving so it is not overwritten`
        )
      }
      const known = new Set(next.map((i) => i.id))
      toWrite = [...disk.filter((i) => !known.has(i.id)), ...next]
    }
    this.io.mkdirSync(dirname(this.filePath), { recursive: true })
    const tmp = `${this.filePath}.tmp`
    retry(() =>
      this.io.writeFileSync(tmp, JSON.stringify({ version: 1, items: toWrite }, null, 1), 'utf8')
    )
    retry(() => this.io.renameSync(tmp, this.filePath))
    this.items = toWrite
    this.unreadable = false
  }
}
