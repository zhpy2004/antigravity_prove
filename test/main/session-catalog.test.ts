import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  ArchivedSessions,
  OwnSessions,
  annotateSessions,
  classifySessions,
  readConversationIds
} from '../../src/main/session-catalog'
import type { WorktreeRecord } from '../../src/shared/git-types'
import type { SessionSummary } from '../../src/shared/types'

const AGY_HOME = 'C:\\Users\\u\\AppData\\Roaming\\antigravity-desktop\\agy-home'
const RAW: SessionSummary[] = [
  { sessionId: 'd1', title: 'Novel ch1', cwd: '/d%3A/sample-notes' },
  { sessionId: 'd2', title: 'Red Panda', cwd: AGY_HOME }, // desktop, no project: agy reports its own cwd
  { sessionId: 'c1', title: 'Probe', cwd: '/C:/tmp/phase1' }, // CLI, made by another tool
  { sessionId: 'o1', title: 'Mine', cwd: '/E:/proj' } // CLI, made by this app
]

test('keeps desktop-app sessions and our own, drops other CLI sessions', () => {
  const out = classifySessions(RAW, {
    desktopIds: new Set(['d1', 'd2']),
    ownIds: new Set(['o1']),
    agyHome: AGY_HOME
  })
  expect(out.map((s) => s.sessionId)).toEqual(['d1', 'd2', 'o1'])
  expect(out.find((s) => s.sessionId === 'd1')).toMatchObject({
    source: 'desktop',
    inProject: true
  })
  expect(out.find((s) => s.sessionId === 'o1')).toMatchObject({ source: 'app', inProject: true })
})

test("a session whose cwd is agy's own working dir has no project", () => {
  const out = classifySessions(RAW, {
    desktopIds: new Set(['d2']),
    ownIds: new Set(),
    agyHome: AGY_HOME
  })
  expect(out).toEqual([expect.objectContaining({ sessionId: 'd2', inProject: false })])
})

test('agy home match ignores spelling and case', () => {
  const out = classifySessions(
    [{ sessionId: 'd2', cwd: '/c%3A/users/u/appdata/roaming/antigravity-desktop/agy-home/' }],
    { desktopIds: new Set(['d2']), ownIds: new Set(), agyHome: AGY_HOME }
  )
  expect(out[0].inProject).toBe(false)
})

test('readConversationIds lists ids from file names only; a missing dir is empty', () => {
  const dir = mkdtempSync(join(tmpdir(), 'conv-'))
  writeFileSync(join(dir, 'abc.pb'), 'x')
  writeFileSync(join(dir, 'def.db'), 'x')
  mkdirSync(join(dir, 'sub'))
  expect([...readConversationIds(dir)].sort()).toEqual(['abc', 'def', 'sub'])
  expect(readConversationIds(join(dir, 'nope')).size).toBe(0)
})

test('OwnSessions remembers ids across restarts and survives a corrupt file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'own-'))
  const file = join(dir, 'own-sessions.json')
  const a = new OwnSessions(file)
  a.add('s1')
  a.add('s2')
  a.add('s1')
  expect([...new OwnSessions(file).ids()].sort()).toEqual(['s1', 's2'])
  expect(readdirSync(dir)).toEqual(['own-sessions.json'])
  writeFileSync(file, '{bad', 'utf8')
  expect(new OwnSessions(file).ids().size).toBe(0)
})

test('OwnSessions.adopt adds only unknown ids, in one write, and keeps them across restarts', () => {
  const dir = mkdtempSync(join(tmpdir(), 'own-'))
  const file = join(dir, 'own-sessions.json')
  const a = new OwnSessions(file)
  a.add('s1')
  a.adopt(['s1', 's2', 's3', ''])
  expect([...new OwnSessions(file).ids()].sort()).toEqual(['s1', 's2', 's3'])
  a.adopt(['s2']) // nothing new: no rewrite
  expect(readdirSync(dir)).toEqual(['own-sessions.json'])
})

test('ArchivedSessions stores id + time, survives reopen, treats a bad file as empty', () => {
  const dir = mkdtempSync(join(tmpdir(), 'arch-'))
  const file = join(dir, 'archived-sessions.json')
  const a = new ArchivedSessions(file)
  expect(a.all().size).toBe(0)
  a.set('s1', 100)
  a.set('s2', 200)
  a.delete('s2')
  a.delete('nope')
  expect(a.get('s1')).toBe(100)
  expect(a.get('s2')).toBeUndefined()
  expect(new Map(new ArchivedSessions(file).all())).toEqual(new Map([['s1', 100]]))
  expect(readdirSync(dir)).toEqual(['archived-sessions.json'])
  writeFileSync(file, '{bad', 'utf8')
  expect(new ArchivedSessions(file).all().size).toBe(0)
  writeFileSync(
    file,
    JSON.stringify({
      version: 1,
      items: [
        { id: 'x', at: 'no' },
        { id: 'y', at: 5 }
      ]
    })
  )
  expect(new Map(new ArchivedSessions(file).all())).toEqual(new Map([['y', 5]]))
})

test('annotateSessions marks archived sessions and worktree sessions', () => {
  const wt = {
    originFolder: 'E:/proj',
    branch: 'feat',
    sourceBranch: 'main',
    status: 'ready'
  } as WorktreeRecord
  const list: SessionSummary[] = [
    { sessionId: 'a', cwd: 'E:/wt' },
    { sessionId: 'b', cwd: 'E:/proj' }
  ]
  const out = annotateSessions(list, {
    archived: new Map([['a', 42]]),
    worktreeOf: (cwd) => (cwd === 'E:/wt' ? wt : undefined)
  })
  expect(out[0]).toMatchObject({
    sessionId: 'a',
    archivedAt: 42,
    originFolder: 'E:/proj',
    branch: 'feat',
    sourceBranch: 'main',
    worktree: 'ready'
  })
  expect(out[1]).toEqual({ sessionId: 'b', cwd: 'E:/proj' })
})

test('ArchivedSessions: a failed write throws and leaves memory unchanged', () => {
  const dir = mkdtempSync(join(tmpdir(), 'arch-'))
  const blocker = join(dir, 'file')
  writeFileSync(blocker, 'x', 'utf8')
  const a = new ArchivedSessions(join(blocker, 'archived.json')) // parent is a file: writes fail
  expect(() => a.set('s1', 1)).toThrow()
  expect(a.get('s1')).toBeUndefined()

  const ok = join(dir, 'ok.json')
  const b = new ArchivedSessions(ok)
  b.set('s1', 1)
  rmSync(ok)
  mkdirSync(ok) // renaming the temp file over a directory fails
  expect(() => b.delete('s1')).toThrow()
  expect(b.get('s1')).toBe(1)
})

test('a removal that already began reports the worktree as cleaned up', () => {
  const wt = {
    originFolder: 'E:/proj',
    branch: 'feat',
    sourceBranch: 'main',
    status: 'removing',
    removeStartedAt: 5
  } as WorktreeRecord
  const pending = { ...wt, removeStartedAt: undefined } as WorktreeRecord
  const out = (w: WorktreeRecord): string | undefined =>
    annotateSessions([{ sessionId: 'a', cwd: 'E:/wt' }], {
      archived: new Map(),
      worktreeOf: () => w
    })[0].worktree
  expect(out(wt)).toBe('removed')
  expect(out(pending)).toBe('ready')
})
