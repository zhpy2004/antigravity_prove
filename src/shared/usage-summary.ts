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
