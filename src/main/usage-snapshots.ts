import * as fs from 'node:fs'
import { dirname } from 'node:path'
import type { UsageSnapshot } from '../shared/usage-snapshot'

const DEFAULT_MIN_GAP_MS = 30 * 60_000

/**
 * Local history of agy's `/usage` answers, for the quota trend (agy keeps none). One JSON line
 * per snapshot, at most one per `minGapMs`; about 10 KB a day, so no rotation.
 */
export class UsageSnapshots {
  private readonly minGapMs: number
  private lastAt: number | null = null

  constructor(
    private readonly file: string,
    o: { minGapMs?: number } = {}
  ) {
    this.minGapMs = o.minGapMs ?? DEFAULT_MIN_GAP_MS
  }

  /** Returns false (and writes nothing) when the previous snapshot is too recent. */
  record(s: UsageSnapshot): boolean {
    if (this.lastAt === null) this.lastAt = this.readLastAt()
    if (s.at - this.lastAt < this.minGapMs) return false
    fs.mkdirSync(dirname(this.file), { recursive: true })
    fs.appendFileSync(this.file, JSON.stringify(s) + '\n', 'utf8')
    this.lastAt = s.at
    return true
  }

  read(sinceMs: number): UsageSnapshot[] {
    return this.readAll()
      .filter((s) => s.at >= sinceMs)
      .sort((a, b) => a.at - b.at)
  }

  private readLastAt(): number {
    const all = this.readAll()
    return all.length ? all[all.length - 1].at : -Infinity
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
