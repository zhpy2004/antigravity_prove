import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { ConversationLabels } from '../shared/types'

const invalid = (): never => {
  throw Error('CONVERSATION_LABELS')
}
function validate(raw: unknown): ConversationLabels {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return invalid()
  const labels: ConversationLabels = {}
  for (const [key, v] of Object.entries(raw)) {
    if (key === 'pinned' || key === 'starred') {
      if (typeof v !== 'boolean') return invalid()
      labels[key] = v
    } else if (key === 'conversationGroupId') {
      if (typeof v !== 'string' || v.length > 80 || /\p{Cc}/u.test(v)) return invalid()
      labels[key] = v.trim()
    } else if (key === 'tags') {
      if (
        !Array.isArray(v) ||
        v.length > 20 ||
        v.some((t) => typeof t !== 'string' || !t.trim() || t.length > 48 || /\p{Cc}/u.test(t))
      )
        return invalid()
      labels.tags = [...new Set(v.map((t) => t.trim()))]
    } else return invalid()
  }
  return labels
}
export class ConversationStore {
  private rows = new Map<string, ConversationLabels>()
  constructor(private path: string) {
    try {
      const items: unknown = JSON.parse(readFileSync(path, 'utf8'))
      if (Array.isArray(items))
        for (const item of items) {
          if (typeof item?.id !== 'string') continue
          try {
            this.rows.set(item.id, validate(item.labels))
          } catch {
            /* skip malformed rows */
          }
        }
    } catch {
      /* first run */
    }
  }
  get(id: string): ConversationLabels | undefined {
    return this.rows.get(id)
  }
  change(id: string, patch: unknown): ConversationLabels {
    if (!id || typeof id !== 'string' || id.length > 160) return invalid()
    const next = new Map(this.rows)
    const labels = { ...this.get(id), ...validate(patch) }
    next.set(id, labels)
    mkdirSync(dirname(this.path), { recursive: true })
    writeFileSync(
      this.path + '.tmp',
      JSON.stringify([...next].map(([id, labels]) => ({ id, labels }))),
      'utf8'
    )
    renameSync(this.path + '.tmp', this.path)
    this.rows = next
    return labels
  }
}
