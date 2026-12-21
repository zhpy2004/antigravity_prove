import { appendFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { UsageSnapshots } from '../../src/main/usage-snapshots'
import type { UsageSnapshot } from '../../src/shared/usage-snapshot'

const MIN = 60_000
const snap = (at: number): UsageSnapshot => ({
  at,
  buckets: [{ group: 'G', window: 'weekly', remaining: 0.5 }]
})
const dir = (): string => mkdtempSync(join(tmpdir(), 'snaps-'))

test('records at most once per 30 minutes, also across restarts', () => {
  const file = join(dir(), 'usage-snapshots.jsonl')
  const a = new UsageSnapshots(file)
  expect(a.record(snap(1_000_000))).toBe(true)
  expect(a.record(snap(1_000_000 + 10 * MIN))).toBe(false)
  const b = new UsageSnapshots(file)
  expect(b.record(snap(1_000_000 + 20 * MIN))).toBe(false)
  expect(b.record(snap(1_000_000 + 31 * MIN))).toBe(true)
  expect(b.read(0).map((s) => s.at)).toEqual([1_000_000, 1_000_000 + 31 * MIN])
})

test('read skips torn lines and filters by time', () => {
  const file = join(dir(), 's.jsonl')
  const log = new UsageSnapshots(file, { minGapMs: 0 })
  log.record(snap(1000))
  appendFileSync(file, '{"at": 5, "buck\n')
  appendFileSync(file, 'not json\n')
  log.record(snap(2000))
  expect(log.read(0).map((s) => s.at)).toEqual([1000, 2000])
  expect(log.read(1500).map((s) => s.at)).toEqual([2000])
})

test('a missing file reads as empty', () => {
  expect(new UsageSnapshots(join(dir(), 'none.jsonl')).read(0)).toEqual([])
})

test('records on >= 1% remaining change or group/window membership change after 1-minute debounce, including across restarts', () => {
  const file = join(dir(), 'usage-snapshots.jsonl')
  const a = new UsageSnapshots(file)
  const baseAt = 10_000_000
  expect(
    a.record({ at: baseAt, buckets: [{ group: 'G', window: 'weekly', remaining: 0.5 }] })
  ).toBe(true)
  // Large drop within 1-minute debounce is suppressed.
  expect(
    a.record({ at: baseAt + 30_000, buckets: [{ group: 'G', window: 'weekly', remaining: 0.3 }] })
  ).toBe(false)
  // Tiny (< 1%) drift after 1 minute is suppressed.
  expect(
    a.record({
      at: baseAt + 90_000,
      buckets: [{ group: 'G', window: 'weekly', remaining: 0.495 }]
    })
  ).toBe(false)
  // >= 1% change after 1 minute is recorded even across restart.
  const b = new UsageSnapshots(file)
  expect(
    b.record({
      at: baseAt + 2 * MIN,
      buckets: [{ group: 'G', window: 'weekly', remaining: 0.49 }]
    })
  ).toBe(true)
  // Membership change (new window/group) after 1-minute debounce is recorded even with same remaining values.
  expect(
    b.record({
      at: baseAt + 3 * MIN,
      buckets: [
        { group: 'G', window: 'weekly', remaining: 0.49 },
        { group: 'C', window: '5h', remaining: 1 }
      ]
    })
  ).toBe(true)
  // Identical buckets after 2 minutes are still suppressed until 30-minute heartbeat.
  expect(
    b.record({
      at: baseAt + 5 * MIN,
      buckets: [
        { group: 'G', window: 'weekly', remaining: 0.49 },
        { group: 'C', window: '5h', remaining: 1 }
      ]
    })
  ).toBe(false)
  // Exact 1% float boundary (0.58 -> 0.57) is also detected.
  expect(
    b.record({
      at: baseAt + 7 * MIN,
      buckets: [
        { group: 'G', window: 'weekly', remaining: 0.58 },
        { group: 'C', window: '5h', remaining: 1 }
      ]
    })
  ).toBe(true)
  expect(
    b.record({
      at: baseAt + 9 * MIN,
      buckets: [
        { group: 'G', window: 'weekly', remaining: 0.57 },
        { group: 'C', window: '5h', remaining: 1 }
      ]
    })
  ).toBe(true)
  expect(b.read(0).map((s) => s.at)).toEqual([
    baseAt,
    baseAt + 2 * MIN,
    baseAt + 3 * MIN,
    baseAt + 7 * MIN,
    baseAt + 9 * MIN
  ])
})
