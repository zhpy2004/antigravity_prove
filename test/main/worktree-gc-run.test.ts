import * as fs from 'node:fs'
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WorktreeStore } from '../../src/main/git/worktree'
import { WorktreeService } from '../../src/main/git/worktree-service'
import { GitError, runGit } from '../../src/main/git/run-git'
import { removeWorktree } from '../../src/main/git/safe-remove'
import { SessionArchive } from '../../src/main/session-archive'
import { ArchivedSessions, annotateSessions } from '../../src/main/session-catalog'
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

async function setup(
  o: {
    remove?: typeof removeWorktree
    open?: Set<string>
    git?: typeof runGit
    fsOps?: { unlink: (p: string) => Promise<void>; rmdir: (p: string) => Promise<void> }
    cwds?: () => string[]
  } = {}
) {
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
    remove: o.remove,
    git: o.git,
    fsOps: o.fsOps,
    loadedCwds: o.cwds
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
      files: 1,
      fingerprint: expect.any(String)
    })
    expect(archived.get('sess-1')).toBeUndefined()
    expect(await archive.archiveSession('sess-1', { force: true })).toEqual({ ok: true })
    expect(archived.get('sess-1')).toBe(1000)
    expect(store.byId(rec.id)?.archiveConfirmedDirty).toBeTruthy()
  })

  it('Archive anyway confirms what the dialog showed: changed since, it asks again', async () => {
    const { archive, rec, archived } = await setup()
    fs.writeFileSync(join(rec.path, 'a.txt'), 'changed\n')
    const first = await archive.archiveSession('sess-1')
    if (first.ok || first.reason !== 'dirty') throw new Error('expected dirty')
    fs.writeFileSync(join(rec.path, 'b.txt'), 'new work\n') // more changes after the dialog
    const second = await archive.archiveSession('sess-1', {
      force: true,
      fingerprint: first.fingerprint
    })
    expect(second).toMatchObject({ ok: false, reason: 'dirty', files: 2 })
    expect(archived.get('sess-1')).toBeUndefined()
    const again = second as { fingerprint: string | null }
    expect(
      await archive.archiveSession('sess-1', { force: true, fingerprint: again.fingerprint })
    ).toEqual({ ok: true })
    expect(archived.get('sess-1')).toBe(1000)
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

  it('keeps a worktree whose already-dirty tracked file was edited again after confirming (R25)', async () => {
    const { svc, archive, rec, store } = await setup()
    fs.writeFileSync(join(rec.path, 'a.txt'), 'changed\n')
    await archive.archiveSession('sess-1', { force: true })
    fs.writeFileSync(join(rec.path, 'a.txt'), 'changed, then a lot more work\n') // same status
    await svc.runGc(1000 + 31 * DAY)
    expect(store.byId(rec.id)?.status).toBe('ready')
    expect(fs.existsSync(rec.path)).toBe(true)
  })

  it('keeps a worktree whose untracked file changed size or mtime after confirming (R25)', async () => {
    for (const how of ['size', 'mtime'] as const) {
      const { svc, archive, rec, store } = await setup()
      const f = join(rec.path, 'u.txt')
      fs.writeFileSync(f, 'one\n')
      await archive.archiveSession('sess-1', { force: true })
      if (how === 'size') fs.writeFileSync(f, 'one\ntwo\n')
      else fs.utimesSync(f, new Date(2020, 1, 1), new Date(2020, 1, 1))
      await svc.runGc(1000 + 31 * DAY)
      expect(store.byId(rec.id)?.status).toBe('ready')
      expect(fs.existsSync(rec.path)).toBe(true)
    }
  })

  it('still removes an untouched confirmed-dirty worktree (tracked edit plus untracked file)', async () => {
    const { svc, archive, rec, store } = await setup()
    fs.writeFileSync(join(rec.path, 'a.txt'), 'changed\n')
    fs.writeFileSync(join(rec.path, 'u.txt'), 'one\n')
    await archive.archiveSession('sess-1', { force: true })
    await svc.runGc(1000 + 31 * DAY)
    expect(store.byId(rec.id)?.status).toBe('removed')
  })

  it('a busy that happened before any deletion restores the status and re-reads the changes next time', async () => {
    const remove = vi.fn<typeof removeWorktree>().mockResolvedValueOnce('busy')
    remove.mockImplementation((...a) => removeWorktree(...a))
    let statusCalls = 0
    const git: typeof runGit = (cwd, args, o) => {
      if (args[0] === 'status') statusCalls++
      return runGit(cwd, args, o)
    }
    const { svc, archive, rec, store } = await setup({ remove, git })
    await archive.archiveSession('sess-1')
    await svc.runGc(1000 + 31 * DAY)
    expect(store.byId(rec.id)?.status).toBe('ready')
    expect(store.byId(rec.id)?.removeStartedAt).toBeUndefined()
    const afterFirst = statusCalls
    // the user changes a file in the retry window: the next run reads again and keeps it
    fs.writeFileSync(join(rec.path, 'a.txt'), 'edited outside the app\n')
    await svc.runGc(1000 + 31 * DAY + 6 * 3600_000)
    expect(statusCalls).toBeGreaterThan(afterFirst)
    expect(store.byId(rec.id)?.status).toBe('ready')
    expect(fs.existsSync(rec.path)).toBe(true)
  })

  it('a busy after deletion began keeps going later, without re-reading, even if unarchived', async () => {
    let first = true
    const remove = vi.fn<typeof removeWorktree>(async (r, opts) => {
      if (first) {
        first = false
        await opts.removeTree!(r.path) // really deletes, then reports busy
        return 'busy'
      }
      return removeWorktree(r, opts)
    })
    let statusCalls = 0
    const git: typeof runGit = (cwd, args, o) => {
      if (args[0] === 'status') statusCalls++
      return runGit(cwd, args, o)
    }
    const { svc, archive, rec, store } = await setup({ remove, git })
    await archive.archiveSession('sess-1')
    await svc.runGc(1000 + 31 * DAY)
    expect(store.byId(rec.id)?.status).toBe('removing')
    expect(store.byId(rec.id)?.removeStartedAt).toBe(1000 + 31 * DAY)
    const afterFirst = statusCalls
    await archive.unarchiveSession('sess-1') // not refused: nothing is running now
    await svc.runGc(1000 + 31 * DAY + 6 * 3600_000)
    expect(store.byId(rec.id)?.status).toBe('removed')
    expect(statusCalls).toBe(afterFirst)
  })

  it('a busy after deletion began tells the sidebar, which then shows the session as cleaned up', async () => {
    const remove = vi.fn<typeof removeWorktree>(async (r, opts) => {
      await opts.removeTree!(r.path)
      return 'busy'
    })
    const { svc, archive, rec, store, broadcast } = await setup({ remove })
    await archive.archiveSession('sess-1')
    broadcast.mockClear()
    await svc.runGc(1000 + 31 * DAY)
    expect(broadcast).toHaveBeenCalledWith({ type: 'sessions' })
    const out = annotateSessions([{ sessionId: 'sess-1', cwd: rec.cwd }], {
      archived: new Map(),
      worktreeOf: () => store.byId(rec.id)
    })
    expect(out[0].worktree).toBe('removed')
  })

  it('a removal whose very first deletion fails has not begun: mark cleared, status restored', async () => {
    const fsOps = {
      unlink: vi.fn(async () => {
        throw Object.assign(new Error('busy'), { code: 'EBUSY' })
      }),
      rmdir: vi.fn(async () => {
        throw Object.assign(new Error('busy'), { code: 'EBUSY' })
      })
    }
    let statusCalls = 0
    const git: typeof runGit = (cwd, args, o) => {
      if (args[0] === 'status') statusCalls++
      return runGit(cwd, args, o)
    }
    const { svc, archive, rec, store, broadcast } = await setup({ fsOps, git })
    await archive.archiveSession('sess-1')
    broadcast.mockClear()
    await svc.runGc(1000 + 31 * DAY)
    expect(fsOps.unlink).toHaveBeenCalled()
    expect(store.byId(rec.id)?.status).toBe('ready')
    expect(store.byId(rec.id)?.removeStartedAt).toBeUndefined()
    expect(fs.existsSync(rec.path)).toBe(true)
    expect(broadcast).not.toHaveBeenCalled()
    const before = statusCalls
    await svc.runGc(1000 + 31 * DAY + 6 * 3600_000)
    expect(statusCalls).toBeGreaterThan(before)
  })

  it('a removal that began waits while the session is open', async () => {
    const open = new Set<string>()
    const remove = vi.fn<typeof removeWorktree>(async (r, opts) => {
      await opts.removeTree!(r.path)
      return 'busy'
    })
    const { svc, archive, rec, store } = await setup({ remove, open })
    await archive.archiveSession('sess-1')
    await svc.runGc(1000 + 31 * DAY)
    open.add('sess-1')
    await svc.runGc(1000 + 32 * DAY)
    expect(remove).toHaveBeenCalledTimes(1)
    expect(store.byId(rec.id)?.status).toBe('removing')
  })

  it('load and unarchive are refused only while a removal is actually running', async () => {
    let during: Array<unknown> = []
    const holder: { svc?: WorktreeService; archive?: SessionArchive } = {}
    const remove = vi.fn<typeof removeWorktree>(async (r, opts) => {
      const tryIt = (f: () => unknown): unknown => {
        try {
          f()
          return 'allowed'
        } catch (e) {
          return (e as Error).message
        }
      }
      during = [tryIt(() => holder.svc!.assertNotRemoving('sess-1', r.cwd))]
      await expect(holder.archive!.unarchiveSession('sess-1')).rejects.toThrow(/being cleaned up/)
      return removeWorktree(r, opts)
    })
    const { svc, archive, rec, archived } = await setup({ remove })
    holder.svc = svc
    holder.archive = archive
    await archive.archiveSession('sess-1')
    await svc.runGc(1000 + 31 * DAY)
    expect(String(during[0])).toMatch(/being cleaned up/)
    expect(archived.get('sess-1')).toBe(1000)
    expect(() => svc.assertNotRemoving('sess-1', rec.cwd)).not.toThrow()
  })

  it('a record left in removing without a start mark is judged again in full', async () => {
    const { svc, archive, rec, store } = await setup()
    await archive.archiveSession('sess-1')
    store.patch(rec.id, { status: 'removing' })
    fs.writeFileSync(join(rec.path, 'a.txt'), 'dirty\n')
    await svc.runGc(1000 + 31 * DAY)
    expect(store.byId(rec.id)?.status).toBe('ready')
    expect(fs.existsSync(rec.path)).toBe(true)
    fs.writeFileSync(join(rec.path, 'a.txt'), 'line 1\n')
    store.patch(rec.id, { status: 'removing' })
    await svc.runGc(1000 + 31 * DAY)
    expect(store.byId(rec.id)?.status).toBe('removed')
  })

  it('a recorded allowed root that does not fit the record is ignored', async () => {
    const seen: string[][] = []
    const remove = vi.fn<typeof removeWorktree>(async (_r, opts) => {
      seen.push(opts.allowedRoots)
      return 'nested'
    })
    const { r, svc, archive, rec, store } = await setup({ remove })
    await archive.archiveSession('sess-1')
    await svc.runGc(1000 + 31 * DAY)
    expect(seen[0]).toEqual([rec.allowedRoot])
    // tampered: the root claimed is a broad folder, not the worktree's own parent
    store.patch(rec.id, { allowedRoot: tmp() })
    await svc.runGc(1000 + 31 * DAY)
    expect(seen[1]).toEqual([join(r.dir, '.agy', 'worktrees')])
  })

  it('a session opened or unarchived while the status is being read is not removed', async () => {
    const open = new Set<string>()
    let hook: () => void = () => {}
    const git: typeof runGit = async (cwd, args, o) => {
      const out = await runGit(cwd, args, o)
      if (args[0] === 'status') hook()
      return out
    }
    const { svc, archive, rec, store } = await setup({ open, git })
    await archive.archiveSession('sess-1')
    hook = () => open.add('sess-1')
    await svc.runGc(1000 + 31 * DAY)
    expect(store.byId(rec.id)?.status).toBe('ready')
    expect(fs.existsSync(rec.path)).toBe(true)
    open.clear()
    hook = () => void archive.unarchiveSession('sess-1')
    await svc.runGc(1000 + 31 * DAY)
    expect(store.byId(rec.id)?.status).toBe('ready')
    expect(fs.existsSync(rec.path)).toBe(true)
  })

  it('a failed or timed-out git status keeps the worktree untouched', async () => {
    for (const code of ['timeout', 'failed'] as const) {
      const git: typeof runGit = (cwd, args, o) =>
        args[0] === 'status' ? Promise.reject(new GitError(code, 'boom')) : runGit(cwd, args, o)
      const { svc, archive, rec, store } = await setup({ git })
      await archive.archiveSession('sess-1')
      await svc.runGc(1000 + 40 * DAY)
      expect(store.byId(rec.id)?.status).toBe('ready')
      expect(fs.existsSync(rec.path)).toBe(true)
    }
  })

  it('a worktree with a broken .git link is unreadable: archive asks, gc keeps it', async () => {
    const { svc, archive, rec, store } = await setup()
    fs.rmSync(join(rec.path, '.git'))
    expect(await archive.archiveSession('sess-1')).toEqual({
      ok: false,
      reason: 'dirty',
      files: -1,
      fingerprint: expect.any(String)
    })
    expect(await archive.archiveSession('sess-1', { force: true })).toEqual({ ok: true })
    await svc.runGc(1000 + 40 * DAY)
    expect(store.byId(rec.id)?.status).toBe('ready')
    expect(fs.existsSync(rec.path)).toBe(true)
  })

  it('files added inside an already-untracked folder change the fingerprint', async () => {
    const { svc, archive, rec, store } = await setup()
    fs.mkdirSync(join(rec.path, 'scratch'))
    fs.writeFileSync(join(rec.path, 'scratch', 'a.txt'), '1')
    await archive.archiveSession('sess-1', { force: true })
    fs.writeFileSync(join(rec.path, 'scratch', 'b.txt'), '2')
    await svc.runGc(1000 + 40 * DAY)
    expect(store.byId(rec.id)?.status).toBe('ready')
    expect(fs.existsSync(join(rec.path, 'scratch', 'b.txt'))).toBe(true)
  })

  it('untracked files count even with status.showUntrackedFiles=no', async () => {
    const { r, archive, rec } = await setup()
    r.git('config', 'status.showUntrackedFiles', 'no')
    fs.writeFileSync(join(rec.path, 'mine.txt'), 'x')
    expect(await archive.archiveSession('sess-1')).toEqual({
      ok: false,
      reason: 'dirty',
      files: 1,
      fingerprint: expect.any(String)
    })
  })

  it('a real nested worktree is kept', async () => {
    const { r, svc, archive, rec, store } = await setup()
    r.git('worktree', 'add', '-q', '-b', 'inner', join(rec.path, 'inner'), 'main')
    await archive.archiveSession('sess-1', { force: true })
    await svc.runGc(1000 + 40 * DAY)
    expect(store.byId(rec.id)?.status).toBe('ready')
    expect(fs.existsSync(join(rec.path, 'inner'))).toBe(true)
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

  it('an unlinked worktree that was opened is linked and kept; one with a loaded session is kept', async () => {
    const cwds: string[] = []
    const { svc, rec, store } = await setup({ cwds: () => cwds })
    store.put({ ...store.byId(rec.id)!, sessionId: undefined })
    // opened 1 h before the check: the 24 h clock restarts from the open
    svc.touch(rec.cwd, 30 * 3600_000, 'sess-9')
    expect(store.byId(rec.id)?.sessionId).toBe('sess-9')
    store.put({ ...store.byId(rec.id)!, sessionId: undefined })
    svc.touch(rec.cwd, 30 * 3600_000)
    expect(store.byId(rec.id)?.sessionId).toBeUndefined()
    await svc.runGc(31 * 3600_000)
    expect(fs.existsSync(rec.path)).toBe(true)
    // old enough, but a session is loaded inside it
    cwds.push(rec.cwd)
    await svc.runGc(60 * 3600_000)
    expect(fs.existsSync(rec.path)).toBe(true)
    cwds.length = 0
    await svc.runGc(60 * 3600_000)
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
