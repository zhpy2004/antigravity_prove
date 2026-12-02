import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { snapshotFromUsage, trendSeries, type UsageSnapshot } from '../../src/shared/usage-snapshot'

const fx = (name: string) =>
  JSON.parse(readFileSync(resolve(__dirname, '../fixtures/agy-cli', name), 'utf8'))

test('snapshotFromUsage turns the real /usage sample into three buckets', () => {
  const s = snapshotFromUsage(fx('usage.json').command.data, 1234)!
  expect(s.at).toBe(1234)
  expect(s.buckets).toHaveLength(3)
  const flat = s.buckets.map((b) => [b.group, b.window, b.remaining])
  expect(flat).toContainEqual(['Gemini Models', expect.any(String), 0])
  expect(flat.filter((x) => x[0] === 'Claude and GPT models' && x[2] === 1)).toHaveLength(2)
})

test('unparseable data gives null', () => {
  expect(snapshotFromUsage(null, 1)).toBeNull()
  expect(snapshotFromUsage({ nope: 1 }, 1)).toBeNull()
  expect(snapshotFromUsage({ groups: [] }, 1)).toBeNull()
  expect(snapshotFromUsage({ groups: [{ name: 'G', buckets: [] }] }, 1)).toBeNull()
})

test('trendSeries gives one line per window, oldest first', () => {
  const snaps: UsageSnapshot[] = [
    {
      at: 30,
      buckets: [
        { group: 'A', window: 'weekly', remaining: 0.5 },
        { group: 'A', window: '5h', remaining: 0.1 },
        { group: 'B', window: 'weekly', remaining: 0.9 }
      ]
    },
    { at: 10, buckets: [{ group: 'A', window: 'weekly', remaining: 0.8 }] },
    { at: 20, buckets: [{ group: 'A', window: '5h', remaining: 0.7 }] }
  ]
  const lines = trendSeries(snaps, 'A')
  expect(lines.map((l) => l.label).sort()).toEqual(['5h', 'weekly'])
  expect(lines.find((l) => l.label === 'weekly')!.points).toEqual([
    { at: 10, remaining: 0.8 },
    { at: 30, remaining: 0.5 }
  ])
  expect(lines.find((l) => l.label === '5h')!.points).toEqual([
    { at: 20, remaining: 0.7 },
    { at: 30, remaining: 0.1 }
  ])
  expect(trendSeries(snaps, 'none')).toEqual([])
})
