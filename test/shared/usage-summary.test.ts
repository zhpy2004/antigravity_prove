import { summarizeUsage, type UsageEntry } from '../../src/shared/usage-summary'

const e = (at: number, model: string, extra: Partial<UsageEntry> = {}): UsageEntry => ({
  at,
  sessionId: 's',
  model,
  durationMs: 1000,
  stopReason: 'end_turn',
  toolCalls: 0,
  quotaError: false,
  ...extra
})

test('groups by local day (newest first) and by model (most turns first)', () => {
  const d1 = new Date(2026, 10, 25, 10).getTime()
  const d2 = new Date(2026, 10, 26, 9).getTime()
  const s = summarizeUsage(
    [
      e(d1, 'Gemini 3.8 Flash', { durationMs: 2000 }),
      e(d2, 'Claude Sonnet 4.6 (Thinking)', { quotaError: true }),
      e(d2 + 1000, 'Claude Sonnet 4.6 (Thinking)', { durationMs: 3000 }),
      e(d2 + 2000, '', {})
    ],
    new Date(2026, 10, 26, 12).getTime()
  )
  expect(s.days).toEqual([
    { day: '2026-11-26', turns: 3, durationMs: 5000, quotaErrors: 1 },
    { day: '2026-11-25', turns: 1, durationMs: 2000, quotaErrors: 0 }
  ])
  expect(s.models).toEqual([
    { model: 'Claude Sonnet 4.6 (Thinking)', turns: 2, durationMs: 4000 },
    { model: 'Gemini 3.8 Flash', turns: 1, durationMs: 2000 },
    { model: '', turns: 1, durationMs: 1000 }
  ])
})

test('nothing logged gives empty lists', () => {
  expect(summarizeUsage([], 0)).toEqual({ days: [], models: [] })
})
