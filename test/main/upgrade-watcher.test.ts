import { AgyUpgradeWatcher, type FileMeta } from '../../src/main/agy/upgrade-watcher'
import type { LocatedAgy } from '../../src/main/agy/locate'
import type { AgyUpgradeInfo } from '../../src/shared/types'

const PRIMARY = 'C:\\Users\\dev\\.gemini\\bin\\agy.exe'
const LOCAL = 'C:\\Users\\dev\\AppData\\Local\\agy\\bin\\agy.exe'
const ENV = {
  USERPROFILE: 'C:\\Users\\dev',
  LOCALAPPDATA: 'C:\\Users\\dev\\AppData\\Local',
  PATH: 'C:\\Windows\\System32'
}

function setup(opts: {
  files: Record<string, FileMeta | null>
  locateImpl: () => Promise<LocatedAgy>
  idle?: boolean
  restarting?: boolean
  env?: NodeJS.ProcessEnv
}) {
  let idle = opts.idle ?? true
  let restarting = opts.restarting ?? false
  const files = { ...opts.files }
  const locate = vi.fn(opts.locateImpl)
  const reload = vi.fn(async () => {})
  const upgrades: (AgyUpgradeInfo | null)[] = []
  const stat = vi.fn(async (p: string): Promise<FileMeta | null> => files[p] ?? null)
  const watcher = new AgyUpgradeWatcher({
    env: opts.env ?? ENV,
    stat,
    locate,
    isIdle: () => idle,
    isRestarting: () => restarting,
    reload,
    onUpgrade: (u) => upgrades.push(u)
  })
  return {
    watcher,
    files,
    locate,
    reload,
    upgrades,
    stat,
    setIdle: (v: boolean) => (idle = v),
    setRestarting: (v: boolean) => (restarting = v)
  }
}

test('unchanged candidate metadata never invokes --version discovery', async () => {
  const s = setup({
    files: { [PRIMARY]: { size: 100, mtimeMs: 10 }, [LOCAL]: null },
    locateImpl: async () => ({ path: PRIMARY, version: '1.6.0' })
  })
  await s.watcher.recordActive({ path: PRIMARY, version: '1.6.0' })
  expect(await s.watcher.check()).toBe('unchanged')
  expect(await s.watcher.check()).toBe('unchanged')
  expect(s.locate).not.toHaveBeenCalled()
  expect(s.reload).not.toHaveBeenCalled()
  expect(s.watcher.activeFingerprint()).toEqual({
    path: PRIMARY,
    version: '1.6.0',
    size: 100,
    mtimeMs: 10
  })
})

test('silently reloads when a strictly newer version appears while completely idle', async () => {
  const s = setup({
    files: { [PRIMARY]: { size: 100, mtimeMs: 10 }, [LOCAL]: null },
    locateImpl: async () => ({ path: LOCAL, version: '1.6.1' })
  })
  await s.watcher.recordActive({ path: PRIMARY, version: '1.6.0' })

  s.files[LOCAL] = { size: 120, mtimeMs: 20 }
  expect(await s.watcher.check()).toBe('reloaded')
  expect(s.locate).toHaveBeenCalledTimes(1)
  expect(s.reload).toHaveBeenCalledTimes(1)
})

test('silently reloads when a higher-priority path wins at the same version while idle', async () => {
  const s = setup({
    files: { [PRIMARY]: null, [LOCAL]: { size: 100, mtimeMs: 10 } },
    locateImpl: async () => ({ path: PRIMARY, version: '1.6.0' })
  })
  await s.watcher.recordActive({ path: LOCAL, version: '1.6.0' })

  s.files[PRIMARY] = { size: 100, mtimeMs: 15 }
  expect(await s.watcher.check()).toBe('reloaded')
  expect(s.locate).toHaveBeenCalledTimes(1)
  expect(s.reload).toHaveBeenCalledTimes(1)
})

test('shows upgrade banner when busy, then silently reloads once idle without re-running discovery', async () => {
  const s = setup({
    files: { [PRIMARY]: { size: 100, mtimeMs: 10 }, [LOCAL]: null },
    locateImpl: async () => ({ path: LOCAL, version: '1.6.1' }),
    idle: false
  })
  await s.watcher.recordActive({ path: PRIMARY, version: '1.6.0' })

  s.files[LOCAL] = { size: 120, mtimeMs: 20 }
  expect(await s.watcher.check()).toBe('banner')
  expect(s.reload).not.toHaveBeenCalled()
  expect(s.upgrades.at(-1)).toEqual({
    currentVersion: '1.6.0',
    availableVersion: '1.6.1',
    availablePath: LOCAL
  })

  // Still busy with unchanged metadata: no extra --version call.
  expect(await s.watcher.check()).toBe('banner')
  expect(s.locate).toHaveBeenCalledTimes(1)

  // Once idle, reloads silently without spawning another discovery probe before reload.
  s.setIdle(true)
  expect(await s.watcher.check()).toBe('reloaded')
  expect(s.locate).toHaveBeenCalledTimes(1)
  expect(s.reload).toHaveBeenCalledTimes(1)

  // After reload completes, recordActive clears the banner and records the new fingerprint.
  await s.watcher.recordActive({ path: LOCAL, version: '1.6.1' })
  expect(s.upgrades.at(-1)).toBeNull()
  expect(s.watcher.activeFingerprint()).toEqual({
    path: LOCAL,
    version: '1.6.1',
    size: 120,
    mtimeMs: 20
  })
})

test('disappearing candidate or touched file without an upgrade does not reload or show banner', async () => {
  let winner: LocatedAgy = { path: PRIMARY, version: '1.6.0' }
  const s = setup({
    files: { [PRIMARY]: { size: 100, mtimeMs: 10 }, [LOCAL]: { size: 90, mtimeMs: 5 } },
    locateImpl: async () => winner
  })
  await s.watcher.recordActive({ path: PRIMARY, version: '1.6.0' })

  // Lower-version secondary candidate disappears.
  s.files[LOCAL] = null
  expect(await s.watcher.check()).toBe('unchanged')
  expect(s.locate).toHaveBeenCalledTimes(1)
  expect(s.reload).not.toHaveBeenCalled()

  // Same snapshot -> no second locate().
  expect(await s.watcher.check()).toBe('unchanged')
  expect(s.locate).toHaveBeenCalledTimes(1)

  // Active binary mtime touched, but discovery returns a strictly lower version -> never downgrade.
  s.files[PRIMARY] = { size: 99, mtimeMs: 30 }
  winner = { path: PRIMARY, version: '1.5.9' }
  expect(await s.watcher.check()).toBe('unchanged')
  expect(s.reload).not.toHaveBeenCalled()
  expect(s.upgrades.filter(Boolean)).toEqual([])
})

test('respects AGY_PATH override, skips while restarting, and deduplicates concurrent checks', async () => {
  const custom = 'D:\\custom\\agy.exe'
  let resolveLocate!: (v: LocatedAgy) => void
  const s = setup({
    env: { ...ENV, AGY_PATH: custom },
    files: { [custom]: { size: 100, mtimeMs: 10 } },
    locateImpl: () =>
      new Promise((resolve) => {
        resolveLocate = resolve
      })
  })
  await s.watcher.recordActive({ path: custom, version: '1.6.0' })
  // Only watches AGY_PATH, not default candidates.
  expect(s.stat).toHaveBeenCalledWith(custom)
  expect(s.stat).not.toHaveBeenCalledWith(PRIMARY)

  s.setRestarting(true)
  s.files[custom] = { size: 130, mtimeMs: 25 }
  expect(await s.watcher.check()).toBe('unchanged')
  expect(s.locate).not.toHaveBeenCalled()

  s.setRestarting(false)
  const p1 = s.watcher.check()
  const p2 = s.watcher.check()
  await vi.waitFor(() => expect(s.locate).toHaveBeenCalledTimes(1))
  resolveLocate({ path: custom, version: '1.6.2' })
  expect(await Promise.all([p1, p2])).toEqual(['reloaded', 'reloaded'])
  expect(s.reload).toHaveBeenCalledTimes(1)
})

test('transient locate failure leaves snapshot uncommitted so the next check retries discovery', async () => {
  let attempt = 0
  const s = setup({
    files: { [PRIMARY]: { size: 100, mtimeMs: 10 }, [LOCAL]: null },
    locateImpl: async () => {
      if (++attempt === 1) throw new Error('EBUSY')
      return { path: LOCAL, version: '1.6.1' }
    }
  })
  await s.watcher.recordActive({ path: PRIMARY, version: '1.6.0' })

  s.files[LOCAL] = { size: 120, mtimeMs: 20 }
  expect(await s.watcher.check()).toBe('unchanged')
  expect(s.locate).toHaveBeenCalledTimes(1)
  expect(s.reload).not.toHaveBeenCalled()

  // Same metadata on the next check must retry locate() and reload.
  expect(await s.watcher.check()).toBe('reloaded')
  expect(s.locate).toHaveBeenCalledTimes(2)
  expect(s.reload).toHaveBeenCalledTimes(1)
})

test('failed silent reload leaves snapshot uncommitted so the next check retries reload', async () => {
  const s = setup({
    files: { [PRIMARY]: { size: 100, mtimeMs: 10 }, [LOCAL]: null },
    locateImpl: async () => ({ path: LOCAL, version: '1.6.1' })
  })
  await s.watcher.recordActive({ path: PRIMARY, version: '1.6.0' })
  s.reload.mockRejectedValueOnce(new Error('spawn failed'))

  s.files[LOCAL] = { size: 120, mtimeMs: 20 }
  await expect(s.watcher.check()).rejects.toThrow('spawn failed')
  expect(s.locate).toHaveBeenCalledTimes(1)
  expect(s.reload).toHaveBeenCalledTimes(1)

  // Next check with unchanged metadata must retry instead of returning 'unchanged'.
  expect(await s.watcher.check()).toBe('reloaded')
  expect(s.locate).toHaveBeenCalledTimes(2)
  expect(s.reload).toHaveBeenCalledTimes(2)
})
