import * as fs from 'node:fs'
import { dirname } from 'node:path'
import { normalizeCwd } from '../shared/paths'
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
    if (this.set.has(id)) return
    this.set.add(id)
    fs.mkdirSync(dirname(this.filePath), { recursive: true })
    const tmp = `${this.filePath}.tmp`
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, ids: [...this.set] }), 'utf8')
    fs.renameSync(tmp, this.filePath)
  }
}
