import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AppSettingsStore } from '../../src/main/app-settings'
import { HostServices } from '../../src/main/host-services'
import type { AgyCliResult } from '../../src/shared/agy-cli-data'
import type { HostBroadcast } from '../../src/shared/ipc-contract'

function setup(run: (cmd: string) => Promise<AgyCliResult>) {
  const sent: HostBroadcast[] = []
  const themes: string[] = []
  const settings = new AppSettingsStore(join(mkdtempSync(join(tmpdir(), 'host-')), 's.json'))
  const host = new HostServices({
    settings,
    cli: { run: vi.fn(run), changelog: vi.fn(async () => 'log') } as never,
    broadcast: (e) => sent.push(e),
    applyTheme: (t) => themes.push(t)
  })
  return { host, sent, themes, settings }
}
const ok = (command: 'usage'): AgyCliResult => ({
  ok: true,
  command,
  data: {},
  text: '',
  fetchedAt: 1
})

test('updateSettings saves, broadcasts and applies the theme', () => {
  const { host, sent, themes, settings } = setup(async () => ok('usage'))
  const s = host.updateSettings({ theme: 'light' })
  expect(s.theme).toBe('light')
  expect(settings.get().theme).toBe('light')
  expect(sent).toEqual([{ type: 'settings', settings: s }])
  expect(themes).toEqual(['light'])
})

test('agyCli runs the command and broadcasts the result', async () => {
  const { host, sent } = setup(async () => ok('usage'))
  const r = await host.agyCli('usage', true)
  expect(r.ok).toBe(true)
  expect(sent).toEqual([{ type: 'cli', result: r }])
})

test('a logged-out result marks the agent as logged out', async () => {
  const { host, sent } = setup(async () => ({
    ok: false,
    command: 'credits',
    reason: 'logged-out',
    text: 'Authentication required',
    fetchedAt: 1
  }))
  await host.agyCli('credits')
  expect(host.agentInfo().loggedOut).toBe(true)
  expect(sent).toContainEqual({ type: 'agent', info: null, loggedOut: true })
})

test('setAgentInfo broadcasts the agent and clears logged-out', () => {
  const { host, sent } = setup(async () => ok('usage'))
  const info = {
    authMethods: [],
    promptCapabilities: { image: true, embeddedContext: true },
    canLogout: true
  }
  host.setAgentInfo(info)
  expect(host.agentInfo()).toEqual({ info, loggedOut: false })
  expect(sent.at(-1)).toEqual({ type: 'agent', info, loggedOut: false })
})

test('usageLog returns the entries of the last N days', () => {
  const sent: HostBroadcast[] = []
  const read = vi.fn((since: number) => [{ at: since + 1 }])
  const host = new HostServices({
    settings: new AppSettingsStore(join(mkdtempSync(join(tmpdir(), 'host-')), 's.json')),
    cli: { run: vi.fn(), changelog: vi.fn() } as never,
    broadcast: (e) => sent.push(e),
    applyTheme: () => {},
    usageLog: { read } as never
  })
  const before = Date.now()
  host.usageLog(7)
  const since = read.mock.calls[0][0]
  expect(since).toBeGreaterThanOrEqual(before - 7 * 86_400_000)
  expect(since).toBeLessThan(before - 7 * 86_400_000 + 5_000)
})

describe('usage snapshots', () => {
  const usageData = {
    groups: [
      { name: 'G', buckets: [{ id: 'a', name: 'A', window: 'weekly', remaining_fraction: 0.4 }] }
    ]
  }
  function withSnaps(run: () => Promise<AgyCliResult>, record: (s: unknown) => boolean) {
    return new HostServices({
      settings: new AppSettingsStore(join(mkdtempSync(join(tmpdir(), 'host-')), 's.json')),
      cli: { run: vi.fn(run), changelog: vi.fn() } as never,
      broadcast: () => {},
      applyTheme: () => {},
      usageSnapshots: { record, read: () => [] } as never
    })
  }

  test('a successful /usage answer is snapshotted; a failed one is not', async () => {
    const record = vi.fn(() => true)
    const okRun = async (): Promise<AgyCliResult> => ({
      ok: true,
      command: 'usage',
      data: usageData,
      text: '',
      fetchedAt: 5
    })
    await withSnaps(okRun, record).agyCli('usage')
    expect(record).toHaveBeenCalledTimes(1)
    expect(record.mock.calls[0][0]).toMatchObject({
      buckets: [{ group: 'G', window: 'weekly', remaining: 0.4 }]
    })

    record.mockClear()
    const failRun = async (): Promise<AgyCliResult> => ({
      ok: false,
      command: 'usage',
      reason: 'failed',
      text: '',
      fetchedAt: 5
    })
    await withSnaps(failRun, record).agyCli('usage')
    // other commands and unparseable data are not snapshotted either
    await withSnaps(async () => ({ ...(await okRun()), command: 'credits' }), record).agyCli(
      'credits'
    )
    await withSnaps(async () => ({ ...(await okRun()), data: {} }), record).agyCli('usage')
    expect(record).not.toHaveBeenCalled()
  })

  test('a failing snapshot write does not break the /usage result', async () => {
    const host = withSnaps(
      async () => ({ ok: true, command: 'usage', data: usageData, text: '', fetchedAt: 5 }),
      () => {
        throw new Error('disk full')
      }
    )
    await expect(host.agyCli('usage')).resolves.toMatchObject({ ok: true })
  })

  test('usageSnapshots reads the last N days', () => {
    const read = vi.fn(() => [])
    const host = new HostServices({
      settings: new AppSettingsStore(join(mkdtempSync(join(tmpdir(), 'host-')), 's.json')),
      cli: { run: vi.fn(), changelog: vi.fn() } as never,
      broadcast: () => {},
      applyTheme: () => {},
      usageSnapshots: { record: () => true, read } as never
    })
    const before = Date.now()
    host.usageSnapshots(7)
    expect(read.mock.calls[0][0]).toBeGreaterThanOrEqual(before - 7 * 86_400_000)
  })
})

describe('account', () => {
  function withAcp() {
    const sent: HostBroadcast[] = []
    const acp = { logout: vi.fn(async () => {}), authenticate: vi.fn(async () => {}) }
    const opened: string[] = []
    const settings = new AppSettingsStore(join(mkdtempSync(join(tmpdir(), 'host-')), 's.json'))
    const host = new HostServices({
      settings,
      cli: { run: vi.fn(async () => ok('usage')), changelog: vi.fn() } as never,
      broadcast: (e) => sent.push(e),
      applyTheme: () => {},
      acp: () => acp,
      openExternal: async (u) => void opened.push(u),
      authSettingsFile: join(mkdtempSync(join(tmpdir(), 'gem-')), 'settings.json')
    })
    return { host, sent, acp, opened, settings }
  }

  test('logout asks agy to log out and marks the agent logged out', async () => {
    const { host, sent, acp } = withAcp()
    await host.logout()
    expect(acp.logout).toHaveBeenCalledTimes(1)
    expect(host.agentInfo().loggedOut).toBe(true)
    expect(sent).toContainEqual({ type: 'agent', info: null, loggedOut: true })
  })

  test('authenticate starts agy sign-in and clears logged-out', async () => {
    const { host, acp } = withAcp()
    await host.logout()
    await host.authenticate('oauth-personal')
    expect(acp.authenticate).toHaveBeenCalledWith('oauth-personal')
    expect(host.agentInfo().loggedOut).toBe(false)
  })

  test('recordTier keeps the last tier with the time it was seen', () => {
    const { host, sent, settings } = withAcp()
    const before = Date.now()
    host.recordTier({ name: 'Antigravity Starter Quota', id: 'g1-plus-tier' })
    const t = settings.get().lastTier!
    expect(t.name).toBe('Antigravity Starter Quota')
    expect(t.seenAt).toBeGreaterThanOrEqual(before)
    expect(sent.at(-1)).toMatchObject({ type: 'settings' })
  })

  test('openExternal only opens https links', async () => {
    const { host, opened } = withAcp()
    await host.openExternal('https://antigravity.google/g1-upgrade')
    await expect(host.openExternal('file:///C:/Windows/System32/calc.exe')).rejects.toThrow()
    await expect(host.openExternal('http://example.com')).rejects.toThrow()
    expect(opened).toEqual(['https://antigravity.google/g1-upgrade'])
  })

  test('authSelected reads only security.auth.selectedType from agy settings.json', () => {
    const { host } = withAcp()
    expect(host.authSelected()).toBeNull()
    const f = join(mkdtempSync(join(tmpdir(), 'gem-')), 'settings.json')
    writeFileSync(f, JSON.stringify({ security: { auth: { selectedType: 'oauth-personal' } } }))
    const h2 = new HostServices({
      settings: new AppSettingsStore(join(mkdtempSync(join(tmpdir(), 'host-')), 's.json')),
      cli: { run: vi.fn(), changelog: vi.fn() } as never,
      broadcast: () => {},
      applyTheme: () => {},
      authSettingsFile: f
    })
    expect(h2.authSelected()).toBe('oauth-personal')
  })
})

test('a finished turn refreshes /usage (forced) and broadcasts it', async () => {
  const run = vi.fn(async () => ok('usage'))
  const sent: HostBroadcast[] = []
  const host = new HostServices({
    settings: new AppSettingsStore(join(mkdtempSync(join(tmpdir(), 'host-')), 's.json')),
    cli: { run, changelog: vi.fn() } as never,
    broadcast: (e) => sent.push(e),
    applyTheme: () => {}
  })
  host.onManagerEvent({
    sessionId: 's1',
    type: 'host',
    event: { kind: 'turn_end', result: { stopReason: 'end_turn' } }
  })
  host.onManagerEvent({ sessionId: 's1', type: 'host', event: { kind: 'turn_start', text: 'x' } })
  await vi.waitFor(() => expect(sent).toHaveLength(1))
  expect(run).toHaveBeenCalledTimes(1)
  expect(run).toHaveBeenCalledWith('usage', { force: true })
})

test('appInfo reports the app version and the agy path in use', () => {
  const host = new HostServices({
    settings: new AppSettingsStore(join(mkdtempSync(join(tmpdir(), 'host-')), 's.json')),
    cli: { run: vi.fn(), changelog: vi.fn() } as never,
    broadcast: () => {},
    applyTheme: () => {},
    appInfo: { appVersion: '1.2.3', agyPath: 'C:/Users/x/.gemini/bin/agy.exe' }
  })
  expect(host.appInfo()).toEqual({ appVersion: '1.2.3', agyPath: 'C:/Users/x/.gemini/bin/agy.exe' })
})

test('searchFiles looks in the given folder', async () => {
  const host = new HostServices({
    settings: new AppSettingsStore(join(mkdtempSync(join(tmpdir(), 'host-')), 's.json')),
    cli: { run: vi.fn(), changelog: vi.fn() } as never,
    broadcast: () => {},
    applyTheme: () => {}
  })
  const dir = mkdtempSync(join(tmpdir(), 'hs-'))
  writeFileSync(join(dir, 'parser.ts'), 'x')
  expect(await host.searchFiles(dir, 'pars')).toEqual(['parser.ts'])
})

test('local inventory commands cannot change the account login state', async () => {
  const { host } = setup(async (cmd) =>
    cmd === 'usage'
      ? { ok: false, command: 'usage', reason: 'logged-out', text: '', fetchedAt: 1 }
      : {
          ok: true,
          command: cmd as 'mcp' | 'plugins',
          data: [],
          text: '',
          fetchedAt: Date.now() + 1000
        }
  )
  await host.agyCli('usage')
  await host.agyCli('mcp')
  await host.agyCli('plugins')
  expect(host.agentInfo().loggedOut).toBe(true)
  await expect(host.agyCli('plugin install' as never)).rejects.toThrow(/read-only/)
})
