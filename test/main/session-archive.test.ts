import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ArchivedSessions } from '../../src/main/session-catalog'
import { SessionArchive, isArchiveMethod } from '../../src/main/session-archive'

function make(running: boolean | null) {
  const store = new ArchivedSessions(join(mkdtempSync(join(tmpdir(), 'sa-')), 'a.json'))
  const broadcast = vi.fn()
  const svc = new SessionArchive({
    store,
    broadcast,
    manager: () => (running === null ? null : { isRunning: () => running }),
    now: () => 777
  })
  return { store, broadcast, svc }
}

test('archives an idle session, records the time and broadcasts', async () => {
  const { store, broadcast, svc } = make(false)
  expect(await svc.archiveSession('s1')).toEqual({ ok: true })
  expect(store.get('s1')).toBe(777)
  expect(broadcast).toHaveBeenCalledWith({ type: 'sessions' })
})

test('refuses a running session without recording or broadcasting', async () => {
  const { store, broadcast, svc } = make(true)
  expect(await svc.archiveSession('s1')).toEqual({ ok: false, reason: 'running' })
  expect(store.get('s1')).toBeUndefined()
  expect(broadcast).not.toHaveBeenCalled()
})

test('without a manager the session counts as not running', async () => {
  const { svc } = make(null)
  expect(await svc.archiveSession('s1')).toEqual({ ok: true })
})

test('unarchive removes and broadcasts; bad ids are rejected', async () => {
  const { store, broadcast, svc } = make(false)
  await svc.archiveSession('s1')
  broadcast.mockClear()
  await svc.unarchiveSession('s1')
  expect(store.get('s1')).toBeUndefined()
  expect(broadcast).toHaveBeenCalledWith({ type: 'sessions' })
  await expect(svc.archiveSession('')).rejects.toThrow()
  await expect(svc.unarchiveSession(5 as never)).rejects.toThrow()
})

test('ids like __proto__ are stored as plain keys', async () => {
  const { store, svc } = make(false)
  await svc.archiveSession('__proto__')
  expect(store.get('__proto__')).toBe(777)
  expect(({} as Record<string, unknown>).archivedAt).toBeUndefined()
})

test('isArchiveMethod', () => {
  expect(isArchiveMethod('archiveSession')).toBe(true)
  expect(isArchiveMethod('send')).toBe(false)
})
