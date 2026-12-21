import * as fs from 'node:fs'
import { dirname } from 'node:path'
import type { UsageSnapshot } from '../shared/usage-snapshot'

const DEFAULT_MIN_GAP_MS = 30 * 60_000
const DEFAULT_CHANGE_MIN_GAP_MS = 60_000
const MIN_REMAINING_DELTA = 0.01 - 1e-9

function bucketsChanged(prev: UsageSnapshot['buckets'], next: UsageSnapshot['buckets']): boolean {
  if (prev.length !== next.length) return true
  const prevMap = new Map<string, number>()
  for (const b of prev) prevMap.set(`${b.group}\0${b.window}`, b.remaining)
  const nextKeys = new Set<string>()
  for (const b of next) {
    const key = `${b.group}\0${b.window}`
    const old = prevMap.get(key)
    if (old === undefined || Math.abs(old - b.remaining) >= MIN_REMAINING_DELTA) return true
    nextKeys.add(key)
  }
  return nextKeys.size !== prevMap.size
}

/**
 * Local history of agy's `/usage` answers, for the quota trend (agy keeps none). One JSON line
 * per snapshot: recorded after `minGapMs` (30 min), or after `changeMinGapMs` (1 min) when any
 * bucket's remaining share changes by >= 1% or group/window membership changes.
 */
export class UsageSnapshots {
  private readonly minGapMs: number
  private readonly changeMinGapMs: number
  private lastSnap: UsageSnapshot | null | undefined = undefined

  constructor(
    private readonly file: string,
    o: { minGapMs?: number; changeMinGapMs?: number } = {}
  ) {
    this.minGapMs = o.minGapMs ?? DEFAULT_MIN_GAP_MS
    this.changeMinGapMs = o.changeMinGapMs ?? DEFAULT_CHANGE_MIN_GAP_MS
  }

  /** Returns false (and writes nothing) when the previous snapshot is too recent and unchanged. */
  record(s: UsageSnapshot): boolean {
    if (this.lastSnap === undefined) this.lastSnap = this.readLast()
    const prev = this.lastSnap
    if (prev !== null) {
      const elapsed = s.at - prev.at
      const periodicDue = elapsed >= this.minGapMs
      const changeDue = elapsed >= this.changeMinGapMs && bucketsChanged(prev.buckets, s.buckets)
      if (!periodicDue && !changeDue) return false
    }
    fs.mkdirSync(dirname(this.file), { recursive: true })
    fs.appendFileSync(this.file, JSON.stringify(s) + '\n', 'utf8')
    this.lastSnap = s
    return true
  }

  read(sinceMs: number): UsageSnapshot[] {
    return this.readAll()
      .filter((s) => s.at >= sinceMs)
      .sort((a, b) => a.at - b.at)
  }

  private readLast(): UsageSnapshot | null {
    const all = this.readAll()
    return all.length ? all[all.length - 1] : null
  }

  private readAll(): UsageSnapshot[] {
    let text: string
    try {
      text = fs.readFileSync(this.file, 'utf8')
    } catch {
      return []
    }
    const out: UsageSnapshot[] = []
    for (const line of text.split('\n')) {
      if (!line.trim()) continue
      try {
        const s = JSON.parse(line) as UsageSnapshot
        if (typeof s?.at === 'number' && Array.isArray(s.buckets)) out.push(s)
      } catch {
        /* a torn or foreign line: skip it */
      }
    }
    return out
  }
}
