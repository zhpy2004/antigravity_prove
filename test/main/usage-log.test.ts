import {
  existsSync,
  mkdtempSync,
  readFileSync,
  statSync,
  writeFileSync,
  appendFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { UsageLog } from '../../src/main/usage-log'
import type { UsageEntry } from '../../src/shared/usage-summary'

const entry = (at: number, extra: Partial<UsageEntry> = {}): UsageEntry => ({
  at,
  sessionId: 's1',
  model: 'Claude Sonnet 4.6 (Thinking)',
  durationMs: 1000,
  stopReason: 'end_turn',
  toolCalls: 2,
  quotaError: false,
  ...extra
})
const dir = (): string => mkdtempSync(join(tmpdir(), 'usage-'))

test('appends entries and reads them back, skipping bad lines', () => {
  const d = dir()
  const log = new UsageLog(join(d, 'usage-log.jsonl'))
  log.append(entry(1000))
  appendFileSync(join(d, 'usage-log.jsonl'), 'not json\n')
  log.append(entry(2000, { stopReason: 'cancelled' }))
  expect(log.read(0).map((e) => [e.at, e.stopReason])).toEqual([
    [1000, 'end_turn'],
    [2000, 'cancelled']
  ])
  expect(log.read(1500).map((e) => e.at)).toEqual([2000])
})

test('sessionIds lists every session a turn was logged for', () => {
  const log = new UsageLog(join(dir(), 'usage-log.jsonl'))
  expect(log.sessionIds().size).toBe(0)
  log.append(entry(1000, { sessionId: 'a' }))
  log.append(entry(2000, { sessionId: 'b' }))
  log.append(entry(3000, { sessionId: 'a' }))
  expect([...log.sessionIds()].sort()).toEqual(['a', 'b'])
})

test('a missing file reads as empty', () => {
  expect(new UsageLog(join(dir(), 'none.jsonl')).read(0)).toEqual([])
})

test('past the size limit the file is moved aside by month and still read', () => {
  const d = dir()
  const file = join(d, 'usage-log.jsonl')
  const nov = Date.parse('2026-11-20T10:00:00Z')
  const dec = Date.parse('2026-12-02T10:00:00Z')
  const log = new UsageLog(file, { maxBytes: 400 }) // one line is ~150 bytes
  for (let i = 0; i < 3; i++) log.append(entry(nov + i))
  expect(statSync(file).size).toBeGreaterThan(400)
  log.append(entry(dec))
  expect(existsSync(join(d, 'usage-log-2026-11.jsonl'))).toBe(true)
  expect(readFileSync(file, 'utf8').trim().split('\n')).toHaveLength(1)
  expect(log.read(0).map((e) => e.at)).toEqual([nov, nov + 1, nov + 2, dec])
  expect(log.read(dec).map((e) => e.at)).toEqual([dec])
})

test('moving aside never overwrites an earlier file for the same month', () => {
  const d = dir()
  const file = join(d, 'usage-log.jsonl')
  writeFileSync(join(d, 'usage-log-2026-11.jsonl'), JSON.stringify(entry(5)) + '\n')
  const log = new UsageLog(file, { maxBytes: 100 })
  const nov = Date.parse('2026-11-20T10:00:00Z')
  log.append(entry(nov))
  log.append(entry(nov + 1))
  log.append(entry(nov + 2))
  expect(log.read(0).map((e) => e.at)).toEqual([5, nov, nov + 1, nov + 2])
})
