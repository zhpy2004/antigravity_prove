import * as fs from 'node:fs'
import { dirname } from 'node:path'
import { normalizeCwd } from '../../shared/paths'
import type { WorktreeRecord } from '../../shared/git-types'

/** Only what the app created is ever cleaned up, so this file is the list of what may be deleted. */
const key = (p: string): string => normalizeCwd(p).toLowerCase()

function isInside(child: string, parent: string): boolean {
  const c = key(child)
  const p = key(parent)
  return c === p || c.startsWith(p.endsWith('\\') ? p : `${p}\\`)
}

const STRINGS = [
  'id',
  'path',
  'cwd',
  'originFolder',
  'repoRoot',
  'branch',
  'sourceBranch',
  'startRef'
]
const STATUSES = new Set(['creating', 'ready', 'removing', 'removed', 'failed'])

/** A record read from disk must be fully formed before it can steer a deletion. */
function valid(r: unknown): r is WorktreeRecord {
  const o = r as Record<string, unknown> | null
  if (!o || typeof o !== 'object') return false
  if (!STRINGS.every((k) => typeof o[k] === 'string' && o[k] !== '')) return false
  if (typeof o.createdAt !== 'number' || typeof o.lastOpenedAt !== 'number') return false
  if (typeof o.status !== 'string' || !STATUSES.has(o.status)) return false
  return o.sessionId === undefined || typeof o.sessionId === 'string'
}

export class WorktreeStore {
  // A Map, so ids like "__proto__" are plain keys.
  private map = new Map<string, WorktreeRecord>()

  constructor(private file: string) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (Array.isArray(parsed?.items))
        for (const r of parsed.items) if (valid(r)) this.map.set(r.id, r)
    } catch {
      /* missing or corrupt: start empty, and do not overwrite until the next real write */
    }
  }

  all(): WorktreeRecord[] {
    return [...this.map.values()].map((r) => ({ ...r }))
  }

  byId(id: string): WorktreeRecord | undefined {
    const r = this.map.get(id)
    return r && { ...r }
  }

  /** The most specific live record whose cwd or path equals `cwd`, or whose directory contains it. */
  byCwd(cwd: string): WorktreeRecord | undefined {
    const k = key(cwd)
    let best: WorktreeRecord | undefined
    for (const r of this.all()) {
      if (r.status === 'removed') continue
      if (!(k === key(r.cwd) || k === key(r.path) || isInside(cwd, r.path))) continue
      if (!best || key(r.path).length > key(best.path).length) best = r
    }
    return best
  }

  bySession(id: string): WorktreeRecord | undefined {
    return this.all().find((r) => r.sessionId === id)
  }

  put(r: WorktreeRecord): void {
    const next = new Map(this.map).set(r.id, { ...r })
    this.save(next)
    this.map = next
  }

  patch(id: string, p: Partial<WorktreeRecord>): void {
    const cur = this.map.get(id)
    if (!cur) return
    this.put({ ...cur, ...p, id })
  }

  /** Disk first: a failed write throws and leaves memory unchanged. */
  private save(map: ReadonlyMap<string, WorktreeRecord>): void {
    fs.mkdirSync(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp`
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, items: [...map.values()] }), 'utf8')
    fs.renameSync(tmp, this.file)
  }
}
