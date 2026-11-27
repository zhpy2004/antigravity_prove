import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AppSettingsStore } from '../../src/main/app-settings'
import { HostServices } from '../../src/main/host-services'
import { openLoginWindow } from '../../src/main/login-window'
import type { AgyCliResult } from '../../src/shared/agy-cli-data'
import type { HostBroadcast } from '../../src/shared/ipc-contract'

// agy's official login for client apps is `agy acp --login` in a real terminal (it reads the
// authorization code from the console, not from a pipe). After logging in it stays open as
// the CLI, so the app watches for the login itself (verified with the user 2026-11-27).

const loggedOut: AgyCliResult = {
  ok: false,
  command: 'credits',
  reason: 'logged-out',
  text: 'Authentication required',
  fetchedAt: 0
}
const ok: AgyCliResult = { ok: true, command: 'credits', data: {}, text: '', fetchedAt: 0 }

function setup(results: AgyCliResult[]) {
  const sent: HostBroadcast[] = []
  let exit: (code: number | null) => void = () => {}
  const win = {
    done: new Promise<number | null>((r) => (exit = r)),
    close: vi.fn()
  }
  const openLogin = vi.fn(() => win)
  const restartAgent = vi.fn(async () => {})
  const focusApp = vi.fn()
  const run = vi.fn(async () => results.shift() ?? ok)
  const host = new HostServices({
    settings: new AppSettingsStore(join(mkdtempSync(join(tmpdir(), 'login-')), 's.json')),
    cli: { run, changelog: vi.fn() } as never,
    broadcast: (e) => sent.push(e),
    applyTheme: () => {},
    openLoginWindow: openLogin,
    restartAgent,
    focusApp
  })
  const states = () =>
    sent.filter((e) => e.type === 'login').map((e) => (e as { state: string }).state)
  return {
    host,
    sent,
    win,
    openLogin,
    restartAgent,
    focusApp,
    run,
    states,
    exit: (c: number | null) => exit(c)
  }
}

afterEach(() => vi.useRealTimers())

test('opens agy acp --login in a new console window via start (detached alone gives no console)', () => {
  const spawn = vi.fn(() => ({ pid: 42, once: vi.fn() }))
  const kill = vi.fn()
  const w = openLoginWindow({
    agyPath: 'C:\\agy.exe',
    cwd: 'C:\\home',
    spawn: spawn as never,
    killTree: kill
  })
  expect(spawn).toHaveBeenCalledWith(
    'cmd.exe',
    ['/d', '/s', '/c', '"start "agy login" /wait "C:\\agy.exe" acp --login"'],
    { cwd: 'C:\\home', stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true }
  )
  w.close()
  expect(kill).toHaveBeenCalledWith(42)
})

test('waits for the login, then closes the window, reconnects agy and reports done', async () => {
  vi.useFakeTimers()
  const t = setup([loggedOut, ok])
  await t.host.loginWithGoogle()
  expect(t.openLogin).toHaveBeenCalledTimes(1)
  expect(t.states()).toEqual(['waiting'])
  await vi.advanceTimersByTimeAsync(15_000)
  expect(t.win.close).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(15_000)
  expect(t.run).toHaveBeenCalledWith('credits', { force: true })
  expect(t.win.close).toHaveBeenCalledTimes(1)
  expect(t.restartAgent).toHaveBeenCalledTimes(1)
  expect(t.states()).toEqual(['waiting', 'done'])
  // the user sees it finished: the app comes to the front (they may still be in the browser)
  expect(t.focusApp).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(60_000)
  const credits = t.run.mock.calls.filter((c) => (c as unknown[])[0] === 'credits')
  expect(credits).toHaveLength(2) // polling stopped (a /usage refresh may follow)
})

test('the user closing the window early gets one check, then "not finished"', async () => {
  vi.useFakeTimers()
  const t = setup([loggedOut])
  await t.host.loginWithGoogle()
  t.exit(0)
  await vi.advanceTimersByTimeAsync(0)
  expect(t.run).toHaveBeenCalledTimes(1)
  expect(t.states()).toEqual(['waiting', 'failed'])
  expect(t.restartAgent).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(t.run).toHaveBeenCalledTimes(1)
})

test('after 10 minutes it stops checking and says so, leaving the window alone', async () => {
  vi.useFakeTimers()
  const t = setup(Array.from({ length: 100 }, () => loggedOut))
  await t.host.loginWithGoogle()
  await vi.advanceTimersByTimeAsync(10 * 60_000)
  expect(t.states()).toEqual(['waiting', 'timeout'])
  expect(t.win.close).not.toHaveBeenCalled()
  const n = t.run.mock.calls.length
  await vi.advanceTimersByTimeAsync(60_000)
  expect(t.run).toHaveBeenCalledTimes(n)
})

test('a second click while waiting does not open another window', async () => {
  vi.useFakeTimers()
  const t = setup([loggedOut, loggedOut])
  await t.host.loginWithGoogle()
  await t.host.loginWithGoogle()
  expect(t.openLogin).toHaveBeenCalledTimes(1)
})

test('any successful read-only answer means agy is logged in (clears a stale banner)', async () => {
  // the second answer is fresh (fetched after agy reported the logout)
  const t = setup([loggedOut, { ...ok, fetchedAt: Date.now() + 1000 }])
  await t.host.agyCli('credits')
  expect(t.host.agentInfo().loggedOut).toBe(true)
  await t.host.agyCli('credits')
  expect(t.host.agentInfo().loggedOut).toBe(false)
  expect(t.sent).toContainEqual({ type: 'agent', info: null, loggedOut: false })
})

test('logging out drops cached answers, and an answer from before the logout never clears it', async () => {
  const sent: HostBroadcast[] = []
  const clearCache = vi.fn()
  // a cached /credits answer fetched before the logout
  const stale: AgyCliResult = { ...ok, fetchedAt: Date.now() - 10_000 }
  const run = vi.fn(async () => stale)
  const host = new HostServices({
    settings: new AppSettingsStore(join(mkdtempSync(join(tmpdir(), 'login-')), 's.json')),
    cli: { run, changelog: vi.fn(), clearCache } as never,
    broadcast: (e) => sent.push(e),
    applyTheme: () => {},
    acp: () => ({ logout: async () => {}, authenticate: async () => {} })
  })
  await host.logout()
  expect(clearCache).toHaveBeenCalledTimes(1)
  await host.agyCli('credits')
  expect(host.agentInfo().loggedOut).toBe(true)
  // a fresh answer after the logout does clear it
  run.mockResolvedValue({ ...ok, fetchedAt: Date.now() + 1 })
  await host.agyCli('credits')
  expect(host.agentInfo().loggedOut).toBe(false)
})

test('AgyCli.clearCache makes the next call ask agy again', async () => {
  const { AgyCli } = await import('../../src/main/agy/agy-cli')
  const { EventEmitter } = await import('node:events')
  const procs: InstanceType<typeof EventEmitter>[] = []
  const cli = new AgyCli({
    agyPath: 'a.exe',
    cwd: 'C:\\h',
    spawn: (() => {
      const p = Object.assign(new EventEmitter(), {
        stdout: new EventEmitter(),
        stderr: new EventEmitter(),
        kill: () => true
      })
      procs.push(p)
      setImmediate(() => {
        p.stdout.emit(
          'data',
          Buffer.from('{"command":{"name":"credits","data":{}},"response":""}\n')
        )
        p.emit('close', 0)
      })
      return p
    }) as never
  })
  await cli.run('credits')
  await cli.run('credits')
  expect(procs).toHaveLength(1)
  cli.clearCache()
  await cli.run('credits')
  expect(procs).toHaveLength(2)
})
