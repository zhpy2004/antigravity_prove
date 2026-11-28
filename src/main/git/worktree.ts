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

export class WorktreeStore {
  // A Map, so ids like "__proto__" are plain keys.
  private map = new Map<string, WorktreeRecord>()

  constructor(private file: string) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (Array.isArray(parsed?.items))
        for (const r of parsed.items)
          if (r && typeof r.id === 'string' && typeof r.path === 'string') this.map.set(r.id, r)
    } catch {
      /* missing or corrupt: start empty, and do not overwrite until the next real write */
    }
  }

  all(): WorktreeRecord[] {
    return [...this.map.values()]
  }

  byId(id: string): WorktreeRecord | undefined {
    return this.map.get(id)
  }

  /** The record whose cwd or path equals `cwd`, or whose worktree directory contains it. */
  byCwd(cwd: string): WorktreeRecord | undefined {
    const k = key(cwd)
    return this.all().find((r) => k === key(r.cwd) || k === key(r.path) || isInside(cwd, r.path))
  }

  bySession(id: string): WorktreeRecord | undefined {
    return this.all().find((r) => r.sessionId === id)
  }

  put(r: WorktreeRecord): void {
    const next = new Map(this.map).set(r.id, r)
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
