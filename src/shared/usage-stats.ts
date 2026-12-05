import type { UsageEntry } from './usage-summary'

export type RangeDays = 7 | 30 | 365
export interface HeatCell {
  /** Local YYYY-MM-DD. */
  day: string
  turns: number
  level: 0 | 1 | 2 | 3 | 4
}
export interface UsageStats {
  /** Columns are weeks (Monday first), 7 cells each; days outside the range and in the future are null. */
  heat: (HeatCell | null)[][]
  activeDays: number
  spanDays: number
  longestStreak: number
  sessions: number
  turns: number
  toolCalls: number
  /** Distinct cwd count; null when no entry carries a cwd. */
  folders: number | null
  /** Σ totalTokens; null when no entry carries it. */
  tokens: number | null
  /** `at` of the earliest entry that carries totalTokens. */
  tokensSince: number | null
  /**
   * Σ cachedReadTokens ÷ Σ(inputTokens + cachedReadTokens) over entries having both (agy's
   * inputTokens leaves out cache reads); null on a zero denominator.
   */
  cacheHitRate: number | null
  /** Σ outputTokens ÷ Σ(durationMs / 1000) over entries having outputTokens; null on a zero denominator. */
  tokPerSec: number | null
  /** Most turns first; share is 0..1 of the turns in range. */
  models: { model: string; turns: number; share: number }[]
}

const pad = (n: number): string => String(n).padStart(2, '0')
const dayKey = (d: Date): string =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

export const localDay = (at: number): string => dayKey(new Date(at))

/** Local calendar date `n` days away; Date normalises overflow, so DST shifts cannot skip or repeat a day. */
const addDays = (d: Date, n: number): Date =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)

const dayDiff = (from: Date, to: Date): number =>
  Math.round(
    (Date.UTC(to.getFullYear(), to.getMonth(), to.getDate()) -
      Date.UTC(from.getFullYear(), from.getMonth(), from.getDate())) /
      86_400_000
  )

/** 0 = Monday … 6 = Sunday. */
const mondayIndex = (d: Date): number => (d.getDay() + 6) % 7

export function computeUsageStats(
  entries: UsageEntry[],
  now: number,
  range: RangeDays
): UsageStats {
  const today = new Date(now)
  const todayKey = dayKey(today)
  const start = addDays(today, -(range - 1))
  const startKey = dayKey(start)

  const inRange = entries.filter((e) => {
    const k = localDay(e.at)
    return k >= startKey && k <= todayKey
  })

  const perDay = new Map<string, number>()
  const sessions = new Set<string>()
  const folders = new Set<string>()
  const models = new Map<string, number>()
  let toolCalls = 0
  let tokens: number | null = null
  let tokensSince: number | null = null
  let cached = 0
  let cacheInput = 0
  let output = 0
  let outputSecs = 0
  for (const e of inRange) {
    const k = localDay(e.at)
    perDay.set(k, (perDay.get(k) ?? 0) + 1)
    sessions.add(e.sessionId)
    if (e.cwd) folders.add(e.cwd)
    toolCalls += e.toolCalls
    const name = e.model ?? ''
    models.set(name, (models.get(name) ?? 0) + 1)
    if (e.totalTokens !== undefined) {
      tokens = (tokens ?? 0) + e.totalTokens
      if (tokensSince === null || e.at < tokensSince) tokensSince = e.at
    }
    if (e.inputTokens !== undefined && e.cachedReadTokens !== undefined) {
      // agy's inputTokens counts only uncached input (totalTokens = input + cachedRead + output).
      cacheInput += e.inputTokens + e.cachedReadTokens
      cached += e.cachedReadTokens
    }
    if (e.outputTokens !== undefined) {
      output += e.outputTokens
      outputSecs += e.durationMs / 1000
    }
  }

  const maxPerDay = Math.max(0, ...perDay.values())
  const level = (turns: number): HeatCell['level'] =>
    turns === 0
      ? 0
      : (Math.min(4, Math.max(1, Math.ceil((4 * turns) / maxPerDay))) as HeatCell['level'])

  const gridStart = addDays(start, -mondayIndex(start))
  const weeks = Math.floor(dayDiff(gridStart, today) / 7) + 1
  const heat: (HeatCell | null)[][] = []
  for (let w = 0; w < weeks; w++) {
    const col: (HeatCell | null)[] = []
    for (let i = 0; i < 7; i++) {
      const key = dayKey(addDays(gridStart, w * 7 + i))
      if (key < startKey || key > todayKey) col.push(null)
      else {
        const turns = perDay.get(key) ?? 0
        col.push({ day: key, turns, level: level(turns) })
      }
    }
    heat.push(col)
  }

  let longestStreak = 0
  let run = 0
  for (let i = 0; i < range; i++) {
    if (perDay.has(dayKey(addDays(start, i)))) longestStreak = Math.max(longestStreak, ++run)
    else run = 0
  }

  let spanDays: number = range
  if (range === 365) {
    spanDays = 0
    if (entries.length > 0) {
      const earliest = Math.min(...entries.map((e) => e.at))
      spanDays = Math.min(365, Math.max(0, dayDiff(new Date(earliest), today) + 1))
    }
  }

  const turns = inRange.length
  return {
    heat,
    activeDays: perDay.size,
    spanDays,
    longestStreak,
    sessions: sessions.size,
    turns,
    toolCalls,
    folders: folders.size > 0 ? folders.size : null,
    tokens,
    tokensSince,
    cacheHitRate: cacheInput > 0 ? cached / cacheInput : null,
    tokPerSec: outputSecs > 0 ? output / outputSecs : null,
    models: [...models.entries()]
      .map(([model, n]) => ({ model, turns: n, share: turns > 0 ? n / turns : 0 }))
      .sort((a, b) => b.turns - a.turns)
  }
}

/** Oldest to newest, `days` entries ending today, including days with no turns. */
export function dailyTurns(
  entries: UsageEntry[],
  now: number,
  days: number
): { day: string; turns: number; quotaError: boolean }[] {
  const today = new Date(now)
  const out = new Map<string, { day: string; turns: number; quotaError: boolean }>()
  for (let i = days - 1; i >= 0; i--) {
    const k = dayKey(addDays(today, -i))
    out.set(k, { day: k, turns: 0, quotaError: false })
  }
  for (const e of entries) {
    const d = out.get(localDay(e.at))
    if (!d) continue
    d.turns += 1
    if (e.quotaError) d.quotaError = true
  }
  return [...out.values()]
}
