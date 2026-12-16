import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ForkHistory, SessionForks, type ForkRecord } from '../../src/main/session-forks'
import { applyHostEvent, emptyView } from '../../src/shared/transcript'

test('a fork snapshot is independent of later chunks and excludes thoughts, paths and tool data', () => {
  const h = new ForkHistory()
  h.begin('Check this', [{ kind: 'file', path: 'C:\\private\\full.txt', name: 'full.txt' }])
  h.update(
    { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'Check this' } },
    true
  )
  h.update(
    { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'private' } },
    true
  )
  h.update(
    { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Looking' } },
    true
  )
  h.update({ sessionUpdate: 'tool_call', rawInput: { data: 'private' } }, true)
  h.update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Done' } }, true)
  expect(() => h.snapshot(1)).toThrow('FORK_TURN')
  h.finish(true)
  const snapshot = h.snapshot(1)
  h.begin('Next', [])
  h.update(
    { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Partial' } },
    true
  )
  h.finish(false)
  expect(() => h.snapshot(2)).toThrow('FORK_TURN')
  expect(() => h.snapshot(1.5)).toThrow('FORK_TURN')
  expect(snapshot).toEqual([
    { user: 'Check this', assistant: 'Looking\n\nDone', files: ['full.txt'] }
  ])
  const branch = new ForkHistory(snapshot)
  const payload = branch.begin('Continue', [])
  expect(payload).not.toMatch(/private|Next|Partial/)
  expect(payload).toContain('full.txt')
  expect(
    branch.update(
      { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: payload } },
      true
    )
  ).toMatchObject({ content: { text: 'Continue' } })
})

test('large branches have a bounded first model message and retain a complete read-only history', () => {
  const turns = [
    { user: 'earliest', assistant: 'x'.repeat(160000) },
    { user: 'last', assistant: 'end' }
  ]
  const history = new ForkHistory(turns)
  expect(history.shortened).toBe(true)
  const first = history.begin('continue', [])
  expect(first.length).toBeLessThan(100000)
  expect(first).toContain('last')
  expect(first).not.toContain('earliest')
  const view = applyHostEvent(emptyView('c'), {
    kind: 'fork_history',
    title: 'Child',
    fork: { parent: 'p', turn: 2 },
    turns,
    shortened: true
  })
  expect(view.items).toHaveLength(4)
  expect(view.items[1]).toMatchObject({ text: turns[0].assistant })
  expect(view).toMatchObject({ running: false, forkShortened: true, plan: [], wrapup: null })
})

test('a single oversized exchange still gives the model a valid, role-labelled excerpt of both sides', () => {
  const history = new ForkHistory([
    { user: '"'.repeat(120000) + 'question', assistant: 'x'.repeat(160000) + 'reply' }
  ])
  const payload = history.begin('continue', [])
  expect(payload.length).toBeLessThan(100000)
  expect(history.shortened).toBe(true)
  const [turn] = JSON.parse(payload.split('\n')[1])
  expect(turn.user.endsWith('question')).toBe(true)
  expect(turn.assistant.endsWith('reply')).toBe(true)
})

test('branch records are scoped to userData, de-duplicated on list and removed on permanent deletion', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-forks-'))
  try {
    const store = new SessionForks(dir)
    const row: ForkRecord = {
      sessionId: '../odd\\id',
      cwd: 'C:\\proj',
      title: 'Branch A',
      updatedAt: new Date().toISOString(),
      fork: { parent: 'root', turn: 1 },
      turns: [{ user: 'question', assistant: 'answer' }]
    }
    store.save(row)
    expect(() => store.save(row)).toThrow('FORK_EXISTS')
    const [file] = readdirSync(dir)
    expect(file).toMatch(/^[a-f0-9]{64}\.json$/)
    const fresh = new SessionForks(dir)
    const list = fresh.list([{ sessionId: row.sessionId, title: 'Auto title' }])
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ fork: row.fork, title: row.title, cwd: row.cwd })
    expect(list[0]).not.toHaveProperty('turns')
    expect(fresh.get(row.sessionId)).toEqual(row)
    writeFileSync(join(dir, file), 'invalid json')
    const broken = new SessionForks(dir)
    expect(broken.list([])).toEqual([])
    expect(() => broken.get(row.sessionId)).toThrow()
    fresh.remove(row.sessionId)
    expect(fresh.list([])).toEqual([])
    expect(readdirSync(dir)).toEqual([])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
