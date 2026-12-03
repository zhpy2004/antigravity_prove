import * as fs from 'node:fs'
import { dirname } from 'node:path'

/**
 * Mode / model / thinking level the user chose per session. agy does not keep these across
 * session/load (it reports its defaults), so the app remembers them and sets them again
 * after loading. Persisted as JSON (tmp write + rename).
 */
export class SessionConfigStore {
  private data: Record<string, Record<string, string>> = {}

  constructor(private filePath: string) {
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'))
      if (parsed && typeof parsed.sessions === 'object' && parsed.sessions)
        this.data = parsed.sessions
    } catch {
      /* missing or corrupt: start empty (only means defaults after reload) */
    }
  }

  /** Ids of every session a choice was remembered for. */
  ids(): string[] {
    return Object.keys(this.data)
  }

  get(sessionId: string): Record<string, string> | undefined {
    const v = this.data[sessionId]
    return v ? { ...v } : undefined
  }

  set(sessionId: string, configId: string, value: string): void {
    this.data[sessionId] = { ...this.data[sessionId], [configId]: value }
    fs.mkdirSync(dirname(this.filePath), { recursive: true })
    const tmp = `${this.filePath}.tmp`
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, sessions: this.data }), 'utf8')
    fs.renameSync(tmp, this.filePath)
  }
}
