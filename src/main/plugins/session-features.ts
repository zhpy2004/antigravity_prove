import * as fs from 'node:fs'
import { dirname } from 'node:path'

/**
 * Which plugin features are on for each session: `{ [sessionId]: { [featureKey]: boolean } }`,
 * persisted as userData/session-features.json (tmp write + rename, like session-config.ts).
 * A missing or corrupt file only means every session falls back to the features' defaults.
 */
export class SessionFeatureStore {
  private data = new Map<string, Record<string, boolean>>()

  constructor(private filePath: string) {
    try {
      const sessions = JSON.parse(fs.readFileSync(filePath, 'utf8'))?.sessions
      if (sessions && typeof sessions === 'object') {
        for (const [id, value] of Object.entries(sessions)) {
          if (!value || typeof value !== 'object' || Array.isArray(value)) continue
          const features = Object.entries(value).filter(([, on]) => typeof on === 'boolean')
          this.data.set(id, Object.fromEntries(features) as Record<string, boolean>)
        }
      }
    } catch {
      /* missing or corrupt: start empty */
    }
  }

  get(sessionId: string): Record<string, boolean> | undefined {
    const v = this.data.get(sessionId)
    return v ? { ...v } : undefined
  }

  set(sessionId: string, features: Record<string, boolean>): void {
    this.data.set(sessionId, { ...features })
    fs.mkdirSync(dirname(this.filePath), { recursive: true })
    const tmp = `${this.filePath}.tmp`
    const body = { version: 1, sessions: Object.fromEntries(this.data) }
    fs.writeFileSync(tmp, JSON.stringify(body), 'utf8')
    fs.renameSync(tmp, this.filePath)
  }
}
