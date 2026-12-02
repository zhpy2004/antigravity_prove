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
