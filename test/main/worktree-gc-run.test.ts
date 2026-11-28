import * as fs from 'node:fs'
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WorktreeStore } from '../../src/main/git/worktree'
import { WorktreeService } from '../../src/main/git/worktree-service'
import { removeWorktree } from '../../src/main/git/safe-remove'
import { SessionArchive } from '../../src/main/session-archive'
import { ArchivedSessions } from '../../src/main/session-catalog'
import { makeRepo, type TempRepo } from './git-helpers'

vi.setConfig({ testTimeout: 60_000 })

const DAY = 24 * 3600_000
const cleanups: Array<() => void> = []
afterEach(() => {
  vi.useRealTimers()
  while (cleanups.length) cleanups.pop()!()
})
function tmp(): string {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), 'agy-gc-')))
  cleanups.push(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 3 }))
  return d
}

async function setup(o: { remove?: typeof removeWorktree; open?: Set<string> } = {}) {
  const r: TempRepo = makeRepo()
  cleanups.push(r.cleanup)
  const dir = tmp()
  const store = new WorktreeStore(join(dir, 'worktrees.json'))
  const archived = new ArchivedSessions(join(dir, 'archived.json'))
  const open = o.open ?? new Set<string>()
  const broadcast = vi.fn()
  const svc = new WorktreeService({
    store,
    settings: () => ({ branchPrefix: 'agy', worktreeRoot: null }),
    emptyHooksDir: join(dir, 'empty-hooks'),
    broadcast,
    archivedAt: (id) => archived.get(id),
    isOpen: (id) => open.has(id),
    remove: o.remove
  })
  const archive = new SessionArchive({
    store: archived,
    broadcast,
    manager: () => null,
    worktrees: svc,
    now: () => 1000
  })
  const made = await svc.createWorktree({
    folder: r.dir,
    sourceBranch: 'main',
    firstMessage: 'Fix thing',
    requestId: 'req-00000001'
  })
  await svc.attachWorktreeSession(made.id, 'sess-1')
  // Fake clock: the record's own times start at 0 so the tests control every age.
  store.patch(made.id, { createdAt: 0, lastOpenedAt: 0 })
  const rec = store.byId(made.id)!
  return { r, svc, archive, archived, store, rec, broadcast }
}

const branchExists = (r: TempRepo, b: string): boolean => {
  try {
    r.git('rev-parse', '--verify', '--quiet', `refs/heads/${b}`)
    return true
  } catch {
    return false
  }
}

describe('archive checks', () => {
  it('archive of a dirty worktree needs force', async () => {
    const { archive, rec, store, archived } = await setup()
    fs.writeFileSync(join(rec.path, 'a.txt'), 'changed\n')
    expect(await archive.archiveSession('sess-1')).toEqual({
      ok: false,
      reason: 'dirty',
      files: 1
    })
    expect(archived.get('sess-1')).toBeUndefined()
    expect(await archive.archiveSession('sess-1', { force: true })).toEqual({ ok: true })
    expect(archived.get('sess-1')).toBe(1000)
    expect(store.byId(rec.id)?.archiveConfirmedDirty).toBeTruthy()
  })

  it('a clean worktree archives without force', async () => {
    const { archive, rec, store } = await setup()
    expect(await archive.archiveSession('sess-1')).toEqual({ ok: true })
    expect(store.byId(rec.id)?.archiveConfirmedDirty).toBeUndefined()
  })
})

describe('gc', () => {
  it('removes after 30 days and deletes a safe branch', async () => {
    const { r, svc, archive, rec, store, broadcast } = await setup()
    await archive.archiveSession('sess-1')
    await svc.runGc(1000 + 29 * DAY)
    expect(fs.existsSync(rec.path)).toBe(true)
    await svc.runGc(1000 + 31 * DAY)
    expect(fs.existsSync(rec.path)).toBe(false)
    expect(store.byId(rec.id)?.status).toBe('removed')
    expect(branchExists(r, rec.branch)).toBe(false)
    expect(broadcast).toHaveBeenCalledWith({ type: 'sessions' })
  })

  it('keeps a branch with unpushed commits', async () => {
    const { r, svc, archive, rec, store } = await setup()
    fs.writeFileSync(join(rec.path, 'new.txt'), 'x\n')
    r.git('-C', rec.path, 'add', '-A')
    r.git('-C', rec.path, 'commit', '-q', '-m', 'work')
    await archive.archiveSession('sess-1')
    await svc.runGc(1000 + 31 * DAY)
    expect(store.byId(rec.id)?.status).toBe('removed')
    expect(fs.existsSync(rec.path)).toBe(false)
    expect(branchExists(r, rec.branch)).toBe(true)
  })

  it('never touches unknown folders', async () => {
    const { r, svc, archive } = await setup()
    const mine = join(r.dir, '.agy', 'worktrees', 'hand-made')
    r.git('worktree', 'add', '-q', '-b', 'hand', mine, 'main')
    await archive.archiveSession('sess-1')
    await svc.runGc(1000 + 40 * DAY)
    expect(fs.existsSync(mine)).toBe(true)
  })

  it('keeps one whose session is open, that is unarchived, or that changed after archive', async () => {
    const open = new Set<string>(['sess-1'])
    const { svc, archive, rec, store, archived } = await setup({ open })
    await archive.archiveSession('sess-1')
    await svc.runGc(1000 + 40 * DAY)
    expect(fs.existsSync(rec.path)).toBe(true)
    open.clear()
    fs.writeFileSync(join(rec.path, 'a.txt'), 'later\n')
    await svc.runGc(1000 + 40 * DAY)
    expect(fs.existsSync(rec.path)).toBe(true)
    expect(store.byId(rec.id)?.status).toBe('ready')
    fs.writeFileSync(join(rec.path, 'a.txt'), 'line 1\n')
    await archive.unarchiveSession('sess-1')
    expect(archived.get('sess-1')).toBeUndefined()
    await svc.runGc(1000 + 40 * DAY)
    expect(fs.existsSync(rec.path)).toBe(true)
  })

  it('removes changes that were confirmed at archive', async () => {
    const { svc, archive, rec, store } = await setup()
    fs.writeFileSync(join(rec.path, 'a.txt'), 'changed\n')
    await archive.archiveSession('sess-1', { force: true })
    await svc.runGc(1000 + 31 * DAY)
    expect(store.byId(rec.id)?.status).toBe('removed')
  })

  it('busy removal retries later', async () => {
    const remove = vi.fn<typeof removeWorktree>().mockResolvedValueOnce('busy')
    remove.mockImplementation((...a) => removeWorktree(...a))
    const { svc, archive, rec, store } = await setup({ remove })
    await archive.archiveSession('sess-1')
    await svc.runGc(1000 + 31 * DAY)
    expect(store.byId(rec.id)?.status).toBe('ready')
    expect(fs.existsSync(rec.path)).toBe(true)
    await svc.runGc(1000 + 31 * DAY + 6 * 3600_000)
    expect(store.byId(rec.id)?.status).toBe('removed')
    expect(remove).toHaveBeenCalledTimes(2)
  })

  it('collects an abandoned never-attached worktree after 24 h, only if clean', async () => {
    const { svc, rec, store } = await setup()
    store.put({ ...store.byId(rec.id)!, sessionId: undefined })
    await svc.runGc(rec.createdAt + 23 * 3600_000)
    expect(fs.existsSync(rec.path)).toBe(true)
    fs.writeFileSync(join(rec.path, 'a.txt'), 'dirty\n')
    await svc.runGc(rec.createdAt + 25 * 3600_000)
    expect(fs.existsSync(rec.path)).toBe(true)
    fs.writeFileSync(join(rec.path, 'a.txt'), 'line 1\n')
    await svc.runGc(rec.createdAt + 25 * 3600_000)
    expect(store.byId(rec.id)?.status).toBe('removed')
  })

  it('a stuck creating record older than 24 h is collected through the safe path', async () => {
    const { svc, rec, store } = await setup()
    store.put({ ...store.byId(rec.id)!, sessionId: undefined, status: 'creating' })
    await svc.runGc(rec.createdAt + 25 * 3600_000)
    expect(store.byId(rec.id)?.status).toBe('removed')
    expect(fs.existsSync(rec.path)).toBe(false)
  })

  it('a stuck record outside the allowed roots is left as it is', async () => {
    const { svc, rec, store } = await setup()
    const outside = tmp()
    store.put({
      ...store.byId(rec.id)!,
      sessionId: undefined,
      status: 'creating',
      path: outside,
      cwd: outside
    })
    await svc.runGc(rec.createdAt + 25 * 3600_000)
    expect(store.byId(rec.id)?.status).toBe('creating')
    expect(fs.existsSync(outside)).toBe(true)
  })

  it('start() runs the first check after 1 minute, then every 6 hours; stop() ends it', async () => {
    const { svc } = await setup()
    vi.useFakeTimers()
    const spy = vi.spyOn(svc, 'runGc').mockResolvedValue()
    svc.start()
    await vi.advanceTimersByTimeAsync(59_000)
    expect(spy).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(2_000)
    expect(spy).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(6 * 3600_000)
    expect(spy).toHaveBeenCalledTimes(2)
    svc.stop()
    await vi.advanceTimersByTimeAsync(12 * 3600_000)
    expect(spy).toHaveBeenCalledTimes(2)
  })
})
