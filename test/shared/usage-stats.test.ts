import { computeUsageStats, dailyTurns, localDay } from '../../src/shared/usage-stats'
import type { UsageEntry } from '../../src/shared/usage-summary'

const e = (at: Date, extra: Partial<UsageEntry> = {}): UsageEntry => ({
  at: at.getTime(),
  sessionId: 's',
  model: 'M',
  durationMs: 1000,
  stopReason: 'end_turn',
  toolCalls: 0,
  quotaError: false,
  ...extra
})

// Wednesday 2026-12-02, noon.
const NOW = new Date(2026, 11, 2, 12, 0).getTime()
const day = (d: number, h = 10): Date => new Date(2026, 11, d, h, 0)

test('counts turns, tools, sessions and folders in range', () => {
  const s = computeUsageStats(
    [
      e(day(1), { sessionId: 'a', toolCalls: 2, cwd: '/p/x' }),
      e(day(1, 11), { sessionId: 'a', toolCalls: 3, cwd: '/p/x' }),
      e(day(2), { sessionId: 'b', toolCalls: 1, cwd: '/p/y' }),
      e(new Date(2026, 9, 1), { sessionId: 'old', toolCalls: 9, cwd: '/p/z' })
    ],
    NOW,
    7
  )
  expect(s.turns).toBe(3)
  expect(s.toolCalls).toBe(6)
  expect(s.sessions).toBe(2)
  expect(s.folders).toBe(2)
  expect(s.activeDays).toBe(2)
  expect(s.spanDays).toBe(7)
})

test('heat levels scale to the busiest day', () => {
  const entries = [
    ...Array.from({ length: 8 }, (_, i) => e(day(1, 8 + i))),
    ...Array.from({ length: 2 }, (_, i) => e(day(2, 8 + i))),
    e(day(2, 20))
  ]
  const s = computeUsageStats(entries, NOW, 7)
  const cells = s.heat.flat()
  const byDay = new Map(cells.filter((c) => c).map((c) => [c!.day, c!]))
  expect(byDay.get('2026-12-01')).toMatchObject({ turns: 8, level: 4 })
  expect(byDay.get('2026-12-02')).toMatchObject({ turns: 3, level: 2 })
  expect(byDay.get('2026-11-30')).toMatchObject({ turns: 0, level: 0 })
})

test('heat grid is whole Monday-first weeks, null outside range and after today', () => {
  const s = computeUsageStats([e(day(2))], NOW, 7)
  // range 11-26 (Thu) .. 12-02 (Wed): weeks starting 11-23 and 11-30
  expect(s.heat).toHaveLength(2)
  expect(s.heat.every((w) => w.length === 7)).toBe(true)
  expect(s.heat[0].slice(0, 3)).toEqual([null, null, null])
  expect(s.heat[0][3]?.day).toBe('2026-11-26')
  expect(s.heat[1][0]?.day).toBe('2026-11-30')
  expect(s.heat[1][2]?.day).toBe('2026-12-02')
  expect(s.heat[1].slice(3)).toEqual([null, null, null, null])
})

test('longest streak counts consecutive local days', () => {
  const s = computeUsageStats(
    [new Date(2026, 10, 28), new Date(2026, 10, 29), new Date(2026, 10, 30), day(2)].map((d) =>
      e(d)
    ),
    NOW,
    30
  )
  // Nov 28, 29, 30 then Dec 2 (gap on Dec 1)
  expect(s.longestStreak).toBe(3)
  expect(s.activeDays).toBe(4)
})

test('groups by local day across midnight and month end', () => {
  const late = new Date(2026, 10, 30, 23, 59)
  const early = new Date(2026, 11, 1, 0, 1)
  expect(localDay(late.getTime())).toBe('2026-11-30')
  expect(localDay(early.getTime())).toBe('2026-12-01')
  const s = computeUsageStats([e(late), e(late), e(early)], NOW, 7)
  const byDay = new Map(
    s.heat
      .flat()
      .filter((c) => c)
      .map((c) => [c!.day, c!.turns])
  )
  expect(byDay.get('2026-11-30')).toBe(2)
  expect(byDay.get('2026-12-01')).toBe(1)
  expect(s.longestStreak).toBe(2)
})

test('cache hit rate and tok/s use only entries that have the fields', () => {
  const s = computeUsageStats(
    [
      e(day(1), { inputTokens: 1000, cachedReadTokens: 600, outputTokens: 300, durationMs: 3000 }),
      e(day(1, 11), {
        inputTokens: 1000,
        cachedReadTokens: 200,
        outputTokens: 100,
        durationMs: 1000
      }),
      e(day(2), { durationMs: 50000 }),
      e(day(2, 11), { inputTokens: 5000, durationMs: 50000 })
    ],
    NOW,
    7
  )
  // agy's inputTokens leaves out cache reads: (600 + 200) / (1000 + 1000 + 600 + 200)
  expect(s.cacheHitRate).toBeCloseTo(800 / 2800)
  expect(s.tokPerSec).toBeCloseTo(100)
})

test('cache hit rate stays within 100% when cache reads exceed uncached input', () => {
  // A real agy turn: totalTokens = inputTokens + cachedReadTokens + outputTokens.
  const s = computeUsageStats(
    [
      e(day(1), {
        inputTokens: 22444,
        cachedReadTokens: 47141,
        outputTokens: 1552,
        totalTokens: 71137,
        durationMs: 1000
      })
    ],
    NOW,
    7
  )
  expect(s.cacheHitRate).toBeCloseTo(47141 / (22444 + 47141))
  expect(s.cacheHitRate).toBeLessThanOrEqual(1)
})

test('tokens sum totalTokens and tokensSince is the earliest entry carrying them', () => {
  const first = day(1, 9)
  const s = computeUsageStats(
    [e(day(1, 8)), e(first, { totalTokens: 100 }), e(day(2), { totalTokens: 50 })],
    NOW,
    7
  )
  expect(s.tokens).toBe(150)
  expect(s.tokensSince).toBe(first.getTime())
})

test('old entries without tokens or cwd give nulls, not zeros', () => {
  const s = computeUsageStats([e(day(1)), e(day(2))], NOW, 7)
  expect(s.turns).toBe(2)
  expect(s.folders).toBeNull()
  expect(s.tokens).toBeNull()
  expect(s.tokensSince).toBeNull()
  expect(s.cacheHitRate).toBeNull()
  expect(s.tokPerSec).toBeNull()
})

test('no entries', () => {
  const s = computeUsageStats([], NOW, 365)
  expect(s).toMatchObject({
    activeDays: 0,
    spanDays: 0,
    longestStreak: 0,
    sessions: 0,
    turns: 0,
    toolCalls: 0,
    folders: null,
    tokens: null,
    tokensSince: null,
    cacheHitRate: null,
    tokPerSec: null,
    models: []
  })
  expect(s.heat.flat().every((c) => c === null || (c.turns === 0 && c.level === 0))).toBe(true)
  expect(computeUsageStats([], NOW, 7).spanDays).toBe(7)
})

test('zero denominators give null, not NaN', () => {
  const s = computeUsageStats(
    [e(day(1), { inputTokens: 0, cachedReadTokens: 0, outputTokens: 5, durationMs: 0 })],
    NOW,
    7
  )
  expect(s.cacheHitRate).toBeNull()
  expect(s.tokPerSec).toBeNull()
})

test('models sorted by turns with share of range turns', () => {
  const s = computeUsageStats(
    [
      e(day(1), { model: 'A' }),
      e(day(1, 11), { model: 'B' }),
      e(day(2), { model: 'B' }),
      e(day(2, 11), { model: 'B' }),
      e(day(2, 12), { model: undefined })
    ],
    NOW,
    7
  )
  expect(s.models.map((m) => [m.model, m.turns])).toEqual([
    ['B', 3],
    ['A', 1],
    ['', 1]
  ])
  expect(s.models[0].share).toBeCloseTo(0.6)
  expect(s.models.reduce((n, m) => n + m.share, 0)).toBeCloseTo(1)
})

test('dailyTurns fills empty days and flags quota errors', () => {
  const r = dailyTurns(
    [e(day(1)), e(day(1, 11), { quotaError: true }), e(day(2)), e(new Date(2026, 9, 1))],
    NOW,
    4
  )
  expect(r).toEqual([
    { day: '2026-11-29', turns: 0, quotaError: false },
    { day: '2026-11-30', turns: 0, quotaError: false },
    { day: '2026-12-01', turns: 2, quotaError: true },
    { day: '2026-12-02', turns: 1, quotaError: false }
  ])
})

test("'all' range spans from the first entry, capped at 365", () => {
  expect(computeUsageStats([e(day(2)), e(day(1))], NOW, 365).spanDays).toBe(2)
  expect(computeUsageStats([e(new Date(2026, 10, 22))], NOW, 365).spanDays).toBe(11)
  expect(computeUsageStats([e(new Date(2024, 0, 1))], NOW, 365).spanDays).toBe(365)
  // entries older than the range are out of the stats
  expect(computeUsageStats([e(new Date(2024, 0, 1))], NOW, 365).turns).toBe(0)
})
