import * as fs from 'node:fs'
import { dirname } from 'node:path'
import { normalizeCwd } from '../shared/paths'
import type { WorktreeRecord } from '../shared/git-types'
import type { SessionSummary } from '../shared/types'

/**
 * Which sessions the sidebar shows (user decision 2026-11-26): sessions of the Antigravity
 * desktop app, plus the ones this app created. agy's session/list also returns every agy-CLI
 * session (other tools, probes, smoke tests); those are dropped.
 *
 * Desktop sessions are recognised by an id-named entry in ~/.gemini/antigravity/conversations
 * (directory listing only, file contents are never read). Our own sessions are recorded by id
 * in userData when created.
 *
 * agy reports a desktop conversation that has no project with agy's own working directory as
 * cwd; agy is started in a dedicated `agyHome` folder so those can be told apart.
 */
export function classifySessions(
  raw: SessionSummary[],
  o: { desktopIds: ReadonlySet<string>; ownIds: ReadonlySet<string>; agyHome: string }
): SessionSummary[] {
  const home = normalizeCwd(o.agyHome).toLowerCase()
  const out: SessionSummary[] = []
  for (const s of raw) {
    const source = o.ownIds.has(s.sessionId)
      ? 'app'
      : o.desktopIds.has(s.sessionId)
        ? 'desktop'
        : null
    if (!source) continue
    const inProject = !!s.cwd && normalizeCwd(s.cwd).toLowerCase() !== home
    out.push({ ...s, source, inProject })
  }
  return out
}

/** Ids of the entries in a conversations folder (names only; extension stripped). */
export function readConversationIds(dir: string): Set<string> {
  try {
    return new Set(fs.readdirSync(dir).map((f) => f.replace(/\.[^.]+$/, '')))
  } catch {
    return new Set()
  }
}

/** Ids of sessions this app created, persisted as JSON (tmp write + rename). */
export class OwnSessions {
  private set: Set<string>

  constructor(private filePath: string) {
    this.set = new Set()
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'))
      if (Array.isArray(parsed?.ids))
        for (const id of parsed.ids) if (typeof id === 'string') this.set.add(id)
    } catch {
      /* missing or corrupt: start empty (only affects which old sessions are listed) */
    }
  }

  ids(): ReadonlySet<string> {
    return this.set
  }

  add(id: string): void {
    this.adopt([id])
  }

  /**
   * Adds ids in one write. Used at startup with the sessions the app has other records of (it ran
   * turns in them, or set their mode / model): the list of created sessions alone was found
   * incomplete on a real machine, which left sessions out of the sidebar.
   */
  adopt(ids: Iterable<string>): void {
    let changed = false
    for (const id of ids) {
      if (typeof id !== 'string' || !id || this.set.has(id)) continue
      this.set.add(id)
      changed = true
    }
    if (!changed) return
    fs.mkdirSync(dirname(this.filePath), { recursive: true })
    const tmp = `${this.filePath}.tmp`
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, ids: [...this.set] }), 'utf8')
    fs.renameSync(tmp, this.filePath)
  }
}

/** Adds what the sidebar needs beyond agy's own fields: archive state and worktree origin. */
export function annotateSessions(
  list: SessionSummary[],
  o: {
    archived: ReadonlyMap<string, number>
    worktreeOf(cwd: string): WorktreeRecord | undefined
  }
): SessionSummary[] {
  return list.map((s) => {
    const out: SessionSummary = { ...s }
    const at = o.archived.get(s.sessionId)
    if (at !== undefined) out.archivedAt = at
    const wt = s.cwd ? o.worktreeOf(s.cwd) : undefined
    if (wt && wt.status !== 'failed') {
      out.originFolder = wt.originFolder
      out.branch = wt.branch
      out.sourceBranch = wt.sourceBranch
      // A removal that already began leaves a broken folder: shown as cleaned up.
      const gone =
        wt.status === 'removed' || (wt.status === 'removing' && wt.removeStartedAt !== undefined)
      out.worktree = gone ? 'removed' : 'ready'
    }
    return out
  })
}

/** Sessions archived in this app, id -> archive time, persisted as JSON (tmp write + rename). */
export class ArchivedSessions {
  // A Map, so ids like "__proto__" are plain keys.
  private map = new Map<string, number>()

  constructor(private filePath: string) {
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'))
      if (Array.isArray(parsed?.items))
        for (const it of parsed.items)
          if (typeof it?.id === 'string' && typeof it.at === 'number') this.map.set(it.id, it.at)
    } catch {
      /* missing or corrupt: nothing is archived */
    }
  }

  get(id: string): number | undefined {
    return this.map.get(id)
  }

  all(): ReadonlyMap<string, number> {
    return this.map
  }

  /** Disk first: a failed write throws and leaves memory unchanged. */
  set(id: string, at: number): void {
    const next = new Map(this.map).set(id, at)
    this.save(next)
    this.map = next
  }

  delete(id: string): void {
    if (!this.map.has(id)) return
    const next = new Map(this.map)
    next.delete(id)
    this.save(next)
    this.map = next
  }

  private save(map: ReadonlyMap<string, number>): void {
    fs.mkdirSync(dirname(this.filePath), { recursive: true })
    const tmp = `${this.filePath}.tmp`
    const items = [...map].map(([id, at]) => ({ id, at }))
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, items }), 'utf8')
    fs.renameSync(tmp, this.filePath)
  }
}
