import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'

import type { QueuedPrompt } from '../shared/types'

export type { QueuedPrompt }

/**
 * Pending prompts typed while a turn is running. Persisted as JSON with an atomic
 * tmp-write + rename after every change, so a crash or force-quit keeps them.
 * (Design spec §2.2 says SQLite; M1 uses a JSON file to avoid rebuilding a native
 * module against Electron's ABI on Windows. Same interface.)
 */
export class PromptQueue {
  private items: QueuedPrompt[] = []

  constructor(private filePath: string) {}

  load(): void {
    this.items = []
    if (!existsSync(this.filePath)) return
    let raw: string
    try {
      raw = readFileSync(this.filePath, 'utf8')
    } catch {
      return
    }
    try {
      const parsed = JSON.parse(raw)
      const list = Array.isArray(parsed?.items) ? parsed.items : null
      if (!list) throw new Error('bad shape')
      this.items = list.filter(
        (x: Partial<QueuedPrompt> | null) =>
          x &&
          typeof x.id === 'string' &&
          typeof x.sessionId === 'string' &&
          typeof x.text === 'string'
      )
    } catch {
      try {
        renameSync(this.filePath, `${this.filePath}.corrupt-${Date.now()}`)
      } catch {
        /* best effort */
      }
      this.items = []
    }
  }

  list(sessionId: string): QueuedPrompt[] {
    return this.items.filter((i) => i.sessionId === sessionId).map((i) => ({ ...i }))
  }

  enqueue(sessionId: string, text: string): QueuedPrompt {
    const item: QueuedPrompt = { id: randomUUID(), sessionId, text, createdAt: Date.now() }
    this.items.push(item)
    this.save()
    return { ...item }
  }

  edit(id: string, text: string): void {
    const item = this.find(id)
    item.text = text
    this.save()
  }

  remove(id: string): void {
    const before = this.items.length
    this.items = this.items.filter((i) => i.id !== id)
    if (this.items.length !== before) this.save()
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
    this.items = this.items.map((i) => (i.sessionId === sid ? mine[k++] : i))
    this.save()
  }

  shift(sessionId: string): QueuedPrompt | undefined {
    const idx = this.items.findIndex((i) => i.sessionId === sessionId)
    if (idx < 0) return undefined
    const [item] = this.items.splice(idx, 1)
    this.save()
    return { ...item }
  }

  private find(id: string): QueuedPrompt {
    const item = this.items.find((i) => i.id === id)
    if (!item) throw new Error(`Queued prompt not found: ${id}`)
    return item
  }

  private save(): void {
    mkdirSync(dirname(this.filePath), { recursive: true })
    const tmp = `${this.filePath}.tmp`
    writeFileSync(tmp, JSON.stringify({ version: 1, items: this.items }, null, 1), 'utf8')
    renameSync(tmp, this.filePath)
  }
}
