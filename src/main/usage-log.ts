import * as fs from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { UsageEntry } from '../shared/usage-summary'

const DEFAULT_MAX_BYTES = 5_000_000

/**
 * The app's own record of finished turns (agy keeps no usage history we can read). One JSON
 * line per turn; past `maxBytes` the file is moved aside as `<name>-YYYY-MM.jsonl` (month of
 * its first entry) and a new one starts. Reads include the moved-aside files.
 */
export class UsageLog {
  private readonly maxBytes: number

  constructor(
    private readonly file: string,
    o: { maxBytes?: number } = {}
  ) {
    this.maxBytes = o.maxBytes ?? DEFAULT_MAX_BYTES
  }

  append(e: UsageEntry): void {
    fs.mkdirSync(dirname(this.file), { recursive: true })
    this.rotateIfFull()
    fs.appendFileSync(this.file, JSON.stringify(e) + '\n', 'utf8')
  }

  read(sinceMs: number): UsageEntry[] {
    const out: UsageEntry[] = []
    for (const f of [...this.rotatedFiles(), this.file]) {
      let text: string
      try {
        text = fs.readFileSync(f, 'utf8')
      } catch {
        continue
      }
      for (const line of text.split('\n')) {
        if (!line.trim()) continue
        try {
          const e = JSON.parse(line) as UsageEntry
          if (typeof e?.at === 'number' && e.at >= sinceMs) out.push(e)
        } catch {
          /* a torn or foreign line: skip it */
        }
      }
    }
    return out.sort((a, b) => a.at - b.at)
  }

  /** Ids of every session a turn was logged for (all files). */
  sessionIds(): Set<string> {
    return new Set(this.read(0).map((e) => e.sessionId))
  }

  private stem(): string {
    return basename(this.file).replace(/\.jsonl$/, '')
  }

  /** Moved-aside files, oldest name first. */
  private rotatedFiles(): string[] {
    const dir = dirname(this.file)
    const re = new RegExp(`^${this.stem()}-\\d{4}-\\d{2}(-\\d+)?\\.jsonl$`)
    try {
      return fs
        .readdirSync(dir)
        .filter((n) => re.test(n))
        .sort()
        .map((n) => join(dir, n))
    } catch {
      return []
    }
  }

  private rotateIfFull(): void {
    let size: number
    try {
      size = fs.statSync(this.file).size
    } catch {
      return
    }
    if (size <= this.maxBytes) return
    let month = 'unknown'
    try {
      const first = JSON.parse(fs.readFileSync(this.file, 'utf8').split('\n')[0]) as UsageEntry
      const d = new Date(first.at)
      month = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
    } catch {
      /* keep "unknown" */
    }
    const dir = dirname(this.file)
    let target = join(dir, `${this.stem()}-${month}.jsonl`)
    for (let n = 2; fs.existsSync(target); n++)
      target = join(dir, `${this.stem()}-${month}-${n}.jsonl`)
    fs.renameSync(this.file, target)
  }
}
