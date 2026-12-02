/** One finished turn, as the main process logs it (userData/usage-log.jsonl). */
export interface UsageEntry {
  /** When the turn ended (epoch ms). */
  at: number
  sessionId: string
  /** Model display name at the time, e.g. "Claude Sonnet 4.6 (Thinking)". */
  model?: string
  thought?: string
  mode?: string
  durationMs: number
  /** agy's stopReason, or "error" when the prompt failed. */
  stopReason: string
  /** Last context use agy reported in the turn. */
  contextUsed?: number
  toolCalls: number
  quotaError: boolean
  /** agy PromptResponse.usage for the turn; absent in older entries and when agy sent none. */
  inputTokens?: number
  outputTokens?: number
  cachedReadTokens?: number
  thoughtTokens?: number
  totalTokens?: number
  /** Session folder (normalizeCwd form); absent in older entries. */
  cwd?: string
}

export interface UsageSummary {
  /** Local days, newest first. */
  days: { day: string; turns: number; durationMs: number; quotaErrors: number }[]
  /** Models, most turns first. */
  models: { model: string; turns: number; durationMs: number }[]
}

const localDay = (at: number): string => {
  const d = new Date(at)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function summarizeUsage(entries: UsageEntry[], now: number): UsageSummary {
  void now
  const days = new Map<string, UsageSummary['days'][number]>()
  const models = new Map<string, UsageSummary['models'][number]>()
  for (const e of entries) {
    const key = localDay(e.at)
    const d = days.get(key) ?? { day: key, turns: 0, durationMs: 0, quotaErrors: 0 }
    d.turns += 1
    d.durationMs += e.durationMs
    if (e.quotaError) d.quotaErrors += 1
    days.set(key, d)
    const name = e.model ?? ''
    const m = models.get(name) ?? { model: name, turns: 0, durationMs: 0 }
    m.turns += 1
    m.durationMs += e.durationMs
    models.set(name, m)
  }
  return {
    days: [...days.values()].sort((a, b) => b.day.localeCompare(a.day)),
    models: [...models.values()].sort((a, b) => b.turns - a.turns)
  }
}
