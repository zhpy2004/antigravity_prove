import { contextBreakdown, estimateStats, estimateTokens } from '../../src/shared/context-estimate'
import type { TranscriptItem } from '../../src/shared/types'

const text = (type: 'user' | 'agent' | 'thought', t: string, extra = {}): TranscriptItem => ({
  type,
  id: `${type}-${t.length}`,
  text: t,
  ...extra
})
const tool = (name: string, over: Record<string, unknown> = {}): TranscriptItem =>
  ({
    type: 'tool',
    id: `t-${name}`,
    name,
    kind: 'other',
    status: 'completed',
    title: '',
    paths: [],
    diffs: [],
    ...over
  }) as TranscriptItem

const tokensOf = (b: ReturnType<typeof contextBreakdown>, part: string): number =>
  b.parts.find((p) => p.part === part)?.tokens ?? -1

test('estimateTokens: ascii / 4, non-ascii / 1.5, rounded up', () => {
  expect(estimateTokens('abcd')).toBe(1)
  expect(estimateTokens('你好吗')).toBe(2)
  expect(estimateTokens('')).toBe(0)
  expect(estimateTokens('😀')).toBe(1) // one code point, not two UTF-16 units
})

test('splits used tokens into user, agent, tools and host; the rest is system', () => {
  const items: TranscriptItem[] = [
    text('user', 'a'.repeat(40), {
      attachments: [{ kind: 'file', path: 'p', name: 'b'.repeat(8) }]
    }),
    text('agent', 'c'.repeat(80)),
    tool('read_file', { title: 'd'.repeat(8), output: 'e'.repeat(32) }),
    tool('mcp_agyhost_ask', { title: 'f'.repeat(16) })
  ]
  const b = contextBreakdown(items, { used: 1000, size: 4000 })
  expect(b.estimated).toBe(true)
  expect(b.parts.map((p) => p.part)).toEqual(['user', 'agent', 'tools', 'host', 'system', 'unused'])
  expect(tokensOf(b, 'user')).toBe(12)
  expect(tokensOf(b, 'agent')).toBe(20)
  expect(tokensOf(b, 'tools')).toBe(10)
  expect(tokensOf(b, 'host')).toBe(4)
  expect(tokensOf(b, 'system')).toBe(1000 - 46)
  expect(tokensOf(b, 'unused')).toBe(3000)
})

test('ask questions, options and answers count as host', () => {
  const ask: TranscriptItem = {
    type: 'ask',
    id: 'k',
    questions: [{ question: 'a'.repeat(8), options: [{ label: 'b'.repeat(4) }] } as never],
    answers: { q: 'c'.repeat(4) }
  }
  const b = contextBreakdown([ask], { used: 100, size: 200 })
  expect(tokensOf(b, 'host')).toBe(4)
})

test('thoughts are not counted', () => {
  const b = contextBreakdown([text('thought', 'x'.repeat(400)), text('user', 'abcd')], {
    used: 100,
    size: 200
  })
  expect(tokensOf(b, 'agent')).toBe(0)
  expect(tokensOf(b, 'system')).toBe(99)
})

test('estimate above used is scaled down and residual is 0', () => {
  const b = contextBreakdown([text('user', 'a'.repeat(400)), text('agent', 'b'.repeat(400))], {
    used: 50,
    size: 1000
  })
  expect(tokensOf(b, 'system')).toBe(0)
  const sum = ['user', 'agent', 'tools', 'host'].reduce((n, p) => n + tokensOf(b, p), 0)
  expect(sum).toBe(50)
  expect(tokensOf(b, 'unused')).toBe(950)
})

test('no conversation content gives no breakdown', () => {
  const notice: TranscriptItem = { type: 'notice', id: 'n', text: 'hello' }
  for (const items of [[], [notice], [text('thought', 'abc')]]) {
    const b = contextBreakdown(items, { used: 300, size: 1000 })
    expect(b.estimated).toBe(false)
    expect(b.parts).toEqual([
      { part: 'used', tokens: 300, pct: 30 },
      { part: 'unused', tokens: 700, pct: 70 }
    ])
  }
})

test('percentages always sum to 100', () => {
  let seed = 7
  const rnd = (): number => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const cases: [number, number][] = [
    [3, 1_000_000],
    [1, 1_000_000],
    [999_999, 1_000_000],
    [0, 1000]
  ]
  for (let i = 0; i < 40; i++) {
    const size = 1 + Math.floor(rnd() * 2_000_000)
    cases.push([Math.floor(rnd() * size), size])
  }
  for (const [used, size] of cases) {
    const items = [
      text('user', 'a'.repeat(Math.floor(rnd() * 500))),
      text('agent', 'b'.repeat(Math.floor(rnd() * 900) + 1)),
      tool('x', { output: 'c'.repeat(Math.floor(rnd() * 3000)) })
    ]
    for (const list of [items, []]) {
      const b = contextBreakdown(list, { used, size })
      expect(b.parts.reduce((n, p) => n + p.pct, 0)).toBe(100)
      expect(b.parts.every((p) => Number.isInteger(p.pct) && p.tokens >= 0)).toBe(true)
    }
  }
  expect(contextBreakdown([], { used: 0, size: 0 }).parts.every((p) => p.pct === 0)).toBe(true)
})

test('unchanged items are scanned once; a replaced item is rescanned', () => {
  const a = text('user', 'a'.repeat(40))
  const b = text('agent', 'b'.repeat(40))
  const before = estimateStats.itemScans
  contextBreakdown([a, b], { used: 100, size: 200 })
  expect(estimateStats.itemScans - before).toBe(2)
  contextBreakdown([a, b], { used: 100, size: 200 })
  expect(estimateStats.itemScans - before).toBe(2)
  contextBreakdown([a, { ...b, text: b.type === 'agent' ? b.text + 'x' : '' } as TranscriptItem], {
    used: 100,
    size: 200
  })
  expect(estimateStats.itemScans - before).toBe(3)
})
