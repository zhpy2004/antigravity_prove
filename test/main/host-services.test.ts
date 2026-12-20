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

describe('runtime catalog', () => {
  const rawOptions = [
    {
      id: 'model',
      name: 'Model',
      currentValue: 'gemini-3.8-pro',
      options: [{ value: 'gemini-3.8-pro', name: 'Gemini 3.8 Pro' }]
    },
    {
      id: 'mode',
      name: 'Mode',
      currentValue: 'auto',
      options: [
        { value: 'default', name: 'Default' },
        { value: 'auto', name: 'Auto' }
      ]
    }
  ]

  test('loads persisted lastCatalog as startup fallback, probes with empty MCP and closes immediately', async () => {
    const sent: HostBroadcast[] = []
    const settings = new AppSettingsStore(join(mkdtempSync(join(tmpdir(), 'cat-')), 's.json'))
    const cached = { configOptions: rawOptions, fetchedAt: 100 }
    settings.patch({ lastCatalog: cached })

    const clock = 5_000
    const acp = {
      logout: vi.fn(async () => {}),
      authenticate: vi.fn(async () => {}),
      canCloseSession: true,
      newSession: vi.fn(async () => ({
        sessionId: 'probe-1',
        configOptions: rawOptions,
        tier: { name: 'Pro', id: 'g1-pro' }
      })),
      closeSession: vi.fn(async () => {})
    }
    const host = new HostServices({
      settings,
      cli: { run: vi.fn(async () => ok('usage')), changelog: vi.fn() } as never,
      broadcast: (e) => sent.push(e),
      applyTheme: () => {},
      acp: () => acp,
      probeCwd: 'C:\\agy-home',
      now: () => clock
    })

    expect(host.runtimeCatalog()).toEqual(cached)

    const result = await host.probeCatalog()
    expect(acp.newSession).toHaveBeenCalledTimes(1)
    expect(acp.newSession).toHaveBeenCalledWith('C:\\agy-home', [], '')
    expect(acp.closeSession).toHaveBeenCalledTimes(1)
    expect(acp.closeSession).toHaveBeenCalledWith('probe-1')

    const mode = result?.configOptions.find((o) => o.id === 'mode')
    expect(mode?.currentValue).toBe('auto')
    expect(mode?.options.some((x) => x.value === 'full-access')).toBe(true)
    expect(result?.tier).toEqual({ name: 'Pro', id: 'g1-pro' })
    expect(result?.fetchedAt).toBe(5_000)
    expect(settings.get().lastCatalog).toEqual(result)
    expect(sent).toContainEqual({ type: 'catalog', catalog: result })
  })

  test('skips session/close when unsupported and deduplicates concurrent probes', async () => {
    const settings = new AppSettingsStore(join(mkdtempSync(join(tmpdir(), 'cat-')), 's.json'))
    let resolveProbe!: (v: { sessionId: string; configOptions: typeof rawOptions }) => void
    const acp = {
      logout: vi.fn(async () => {}),
      authenticate: vi.fn(async () => {}),
      canCloseSession: false,
      newSession: vi.fn(
        () =>
          new Promise<{ sessionId: string; configOptions: typeof rawOptions }>((res) => {
            resolveProbe = res
          })
      ),
      closeSession: vi.fn(async () => {})
    }
    const host = new HostServices({
      settings,
      cli: { run: vi.fn(async () => ok('usage')), changelog: vi.fn() } as never,
      broadcast: () => {},
      applyTheme: () => {},
      acp: () => acp,
      now: () => 1_000
    })

    const p1 = host.probeCatalog()
    const p2 = host.probeCatalog()
    resolveProbe({ sessionId: 'probe-2', configOptions: rawOptions })
    const [r1, r2] = await Promise.all([p1, p2])
    expect(acp.newSession).toHaveBeenCalledTimes(1)
    expect(acp.closeSession).not.toHaveBeenCalled()
    expect(r1).toEqual(r2)
    expect(r1?.fetchedAt).toBe(1_000)
  })

  test('probe failure and timeout fall back quietly to cached catalog and still close late sessions', async () => {
    const settings = new AppSettingsStore(join(mkdtempSync(join(tmpdir(), 'cat-')), 's.json'))
    const cached = { configOptions: rawOptions, fetchedAt: 200 }
    settings.patch({ lastCatalog: cached })

    const closeLate = vi.fn(async () => {})
    let mode: 'throw' | 'hang' = 'throw'
    let resolveLate!: (v: { sessionId: string; configOptions: typeof rawOptions }) => void
    const acp = {
      logout: vi.fn(async () => {}),
      authenticate: vi.fn(async () => {}),
      canCloseSession: true,
      newSession: vi.fn(async () => {
        if (mode === 'throw') throw new Error('Authentication required')
        return new Promise<{ sessionId: string; configOptions: typeof rawOptions }>((res) => {
          resolveLate = res
        })
      }),
      closeSession: closeLate
    }
    const host = new HostServices({
      settings,
      cli: { run: vi.fn(async () => ok('usage')), changelog: vi.fn() } as never,
      broadcast: () => {},
      applyTheme: () => {},
      acp: () => acp,
      probeTimeoutMs: 25,
      now: () => 99_999
    })

    await expect(host.probeCatalog()).resolves.toEqual(cached)
    expect(host.runtimeCatalog()).toEqual(cached)
    expect(host.agentInfo().loggedOut).toBe(false)

    mode = 'hang'
    await expect(host.probeCatalog()).resolves.toEqual(cached)
    resolveLate({ sessionId: 'late-probe', configOptions: rawOptions })
    await vi.waitFor(() => expect(closeLate).toHaveBeenCalledWith('late-probe'))
    expect(host.runtimeCatalog()).toEqual(cached)
  })

  test('recordCatalog strips full-access currentValue and keeps fetchedAt on commands-only update', () => {
    const sent: HostBroadcast[] = []
    const settings = new AppSettingsStore(join(mkdtempSync(join(tmpdir(), 'cat-')), 's.json'))
    let clock = 1_000
    const host = new HostServices({
      settings,
      cli: { run: vi.fn(async () => ok('usage')), changelog: vi.fn() } as never,
      broadcast: (e) => sent.push(e),
      applyTheme: () => {},
      now: () => clock
    })

    const withFull = rawOptions.map((o) =>
      o.id === 'mode'
        ? {
            ...o,
            currentValue: 'full-access',
            options: [...o.options, { value: 'full-access', name: 'Full access' }]
          }
        : o
    )
    const saved = host.recordCatalog({ configOptions: withFull })
    expect(saved?.configOptions.find((o) => o.id === 'mode')?.currentValue).toBe('default')
    expect(saved?.fetchedAt).toBe(1_000)

    clock = 9_000
    const updated = host.recordCatalog({ commands: [{ name: 'compact', description: 'Compact' }] })
    expect(updated?.commands).toEqual([{ name: 'compact', description: 'Compact' }])
    expect(updated?.fetchedAt).toBe(1_000)
    expect(settings.get().lastCommands).toEqual([{ name: 'compact', description: 'Compact' }])
    expect(sent.at(-1)).toEqual({ type: 'catalog', catalog: updated })
  })

  test('onForeground probes only on welcome or settings after 12 hours', async () => {
    const TWELVE_HOURS = 12 * 60 * 60_000
    const settings = new AppSettingsStore(join(mkdtempSync(join(tmpdir(), 'cat-')), 's.json'))
    let clock = 1_000
    const acp = {
      logout: vi.fn(async () => {}),
      authenticate: vi.fn(async () => {}),
      canCloseSession: true,
      newSession: vi.fn(async () => ({ sessionId: 'p', configOptions: rawOptions })),
      closeSession: vi.fn(async () => {})
    }
    const host = new HostServices({
      settings,
      cli: { run: vi.fn(async () => ok('usage')), changelog: vi.fn() } as never,
      broadcast: () => {},
      applyTheme: () => {},
      acp: () => acp,
      now: () => clock
    })

    host.recordCatalog({ configOptions: rawOptions })
    clock = 1_000 + TWELVE_HOURS - 1
    host.setCatalogSurface('welcome')
    await host.onForeground()
    expect(acp.newSession).not.toHaveBeenCalled()

    clock = 1_000 + TWELVE_HOURS
    host.setCatalogSurface('session')
    await host.onForeground()
    expect(acp.newSession).not.toHaveBeenCalled()

    host.setCatalogSurface('settings')
    await host.onForeground()
    expect(acp.newSession).toHaveBeenCalledTimes(1)
    expect(host.runtimeCatalog()?.fetchedAt).toBe(clock)

    await host.onForeground()
    expect(acp.newSession).toHaveBeenCalledTimes(1)
  })

  test('refreshRuntimeCatalog forces both ACP probe and /usage refresh, retaining cached catalog on error', async () => {
    const sent: HostBroadcast[] = []
    const settings = new AppSettingsStore(join(mkdtempSync(join(tmpdir(), 'cat-')), 's.json'))
    const cached = { configOptions: rawOptions, fetchedAt: 200 }
    settings.patch({ lastCatalog: cached })

    const updatedOptions = [
      ...rawOptions,
      {
        id: 'speed',
        name: 'speed',
        currentValue: 'standard',
        options: [
          { value: 'standard', name: 'standard' },
          { value: 'fast', name: 'fast' }
        ]
      }
    ]
    let failProbe = false
    const acp = {
      logout: vi.fn(async () => {}),
      authenticate: vi.fn(async () => {}),
      canCloseSession: true,
      newSession: vi.fn(async () => {
        if (failProbe) throw new Error('offline')
        return { sessionId: 'manual-p', configOptions: updatedOptions }
      }),
      closeSession: vi.fn(async () => {})
    }
    const cliRun = vi.fn(async () => ({
      ok: true as const,
      command: 'usage' as const,
      data: { groups: [] },
      text: '',
      fetchedAt: 5_000
    }))
    const host = new HostServices({
      settings,
      cli: { run: cliRun, changelog: vi.fn() } as never,
      broadcast: (e) => sent.push(e),
      applyTheme: () => {},
      acp: () => acp,
      now: () => 5_000
    })

    const res = await host.refreshRuntimeCatalog()
    expect(acp.newSession).toHaveBeenCalledTimes(1)
    expect(cliRun).toHaveBeenCalledWith('usage', { force: true })
    expect(res.ok).toBe(true)
    expect(res.catalog?.configOptions.some((o) => o.id === 'speed')).toBe(true)
    expect(res.usage.ok).toBe(true)

    // When probe fails, cached catalog is preserved and ok is false.
    failProbe = true
    const failed = await host.refreshRuntimeCatalog()
    expect(failed.ok).toBe(false)
    expect(failed.catalog).toEqual(res.catalog)
    expect(host.runtimeCatalog()).toEqual(res.catalog)
    expect(cliRun).toHaveBeenCalledTimes(2)
  })

  test('refreshRuntimeCatalog reports failure when /usage throws or returns failed result', async () => {
    const settings = new AppSettingsStore(join(mkdtempSync(join(tmpdir(), 'cat-')), 's.json'))
    const acp = {
      logout: vi.fn(async () => {}),
      authenticate: vi.fn(async () => {}),
      canCloseSession: true,
      newSession: vi.fn(async () => ({ sessionId: 'p', configOptions: rawOptions })),
      closeSession: vi.fn(async () => {})
    }
    const cliRun = vi.fn(async () => {
      throw new Error('cli crashed')
    })
    const host = new HostServices({
      settings,
      cli: { run: cliRun, changelog: vi.fn() } as never,
      broadcast: () => {},
      applyTheme: () => {},
      acp: () => acp,
      now: () => 7_000
    })
    const res = await host.refreshRuntimeCatalog()
    expect(res.ok).toBe(false)
    expect(res.catalog?.fetchedAt).toBe(7_000)
    expect(res.usage.ok).toBe(false)
  })
})

describe('upgrade state, dynamic appInfo, and unseen version notice', () => {
  test('appInfo supports a dynamic getter so reload updates the reported path immediately', () => {
    let agyPath = 'C:\\old\\agy.exe'
    const host = new HostServices({
      settings: new AppSettingsStore(join(mkdtempSync(join(tmpdir(), 'upg-')), 's.json')),
      cli: { run: vi.fn(), changelog: vi.fn() } as never,
      broadcast: () => {},
      applyTheme: () => {},
      appInfo: () => ({ appVersion: '1.6.0', agyPath })
    })
    expect(host.appInfo()).toEqual({ appVersion: '1.6.0', agyPath: 'C:\\old\\agy.exe' })
    agyPath = 'C:\\new\\agy.exe'
    expect(host.appInfo()).toEqual({ appVersion: '1.6.0', agyPath: 'C:\\new\\agy.exe' })
  })

  test('setUpgradeAvailable broadcasts deduplicated changes and exposes state via agyUpgradeState', () => {
    const sent: HostBroadcast[] = []
    const host = new HostServices({
      settings: new AppSettingsStore(join(mkdtempSync(join(tmpdir(), 'upg-')), 's.json')),
      cli: { run: vi.fn(), changelog: vi.fn() } as never,
      broadcast: (e) => sent.push(e),
      applyTheme: () => {}
    })
    const info = {
      currentVersion: '1.6.0',
      availableVersion: '1.6.1',
      availablePath: 'C:\\new\\agy.exe'
    }
    expect(host.agyUpgradeState()).toEqual({ upgrade: null, versionNotice: null })
    host.setUpgradeAvailable(info)
    host.setUpgradeAvailable({ ...info })
    expect(host.agyUpgradeState().upgrade).toEqual(info)
    expect(sent.filter((e) => e.type === 'upgrade')).toEqual([{ type: 'upgrade', upgrade: info }])
    host.setUpgradeAvailable(null)
    expect(host.agyUpgradeState().upgrade).toBeNull()
    expect(sent.at(-1)).toEqual({ type: 'upgrade', upgrade: null })
  })

  test('recordActiveAgyVersion initializes silently on first run, notifies once per newer version, and never downgrades', () => {
    const sent: HostBroadcast[] = []
    const settings = new AppSettingsStore(join(mkdtempSync(join(tmpdir(), 'upg-')), 's.json'))
    const host = new HostServices({
      settings,
      cli: { run: vi.fn(), changelog: vi.fn() } as never,
      broadcast: (e) => sent.push(e),
      applyTheme: () => {}
    })

    // First run: unset -> initializes silently, no notice shown.
    expect(host.recordActiveAgyVersion('1.6.0')).toBeNull()
    expect(settings.get().lastSeenAgyVersion).toBe('1.6.0')
    expect(host.agyUpgradeState().versionNotice).toBeNull()
    expect(sent.filter((e) => e.type === 'version-notice')).toEqual([
      { type: 'version-notice', notice: null }
    ])

    // Same or older version: still no notice.
    expect(host.recordActiveAgyVersion('1.6.0')).toBeNull()
    expect(host.recordActiveAgyVersion('1.5.9')).toBeNull()
    expect(host.agyUpgradeState().versionNotice).toBeNull()

    // Strictly newer version: emits one-time notice.
    const notice = { version: '1.6.1', previousVersion: '1.6.0' }
    expect(host.recordActiveAgyVersion('1.6.1')).toEqual(notice)
    expect(host.agyUpgradeState().versionNotice).toEqual(notice)
    expect(settings.get().lastSeenAgyVersion).toBe('1.6.0')
    expect(sent.at(-1)).toEqual({ type: 'version-notice', notice })

    // Acknowledging an older version does not downgrade or clear the 1.6.1 notice.
    host.acknowledgeAgyVersion('1.6.0')
    expect(settings.get().lastSeenAgyVersion).toBe('1.6.0')
    expect(host.agyUpgradeState().versionNotice).toEqual(notice)

    // Acknowledging 1.6.1 persists it and clears the notice.
    host.acknowledgeAgyVersion('1.6.1')
    expect(settings.get().lastSeenAgyVersion).toBe('1.6.1')
    expect(host.agyUpgradeState().versionNotice).toBeNull()
    expect(sent.at(-1)).toEqual({ type: 'version-notice', notice: null })

    // Re-recording 1.6.1 no longer notifies.
    expect(host.recordActiveAgyVersion('1.6.1')).toBeNull()
    expect(host.agyUpgradeState().versionNotice).toBeNull()
  })

  test('recordActiveAgyVersion resets corrupted non-semver lastSeenAgyVersion without suppressing future notices', () => {
    const sent: HostBroadcast[] = []
    const settings = new AppSettingsStore(join(mkdtempSync(join(tmpdir(), 'upg-')), 's.json'))
    settings.patch({ lastSeenAgyVersion: 'not-a-semver-value' })
    const host = new HostServices({
      settings,
      cli: { run: vi.fn(), changelog: vi.fn() } as never,
      broadcast: (e) => sent.push(e),
      applyTheme: () => {}
    })

    expect(host.recordActiveAgyVersion('1.6.1')).toBeNull()
    expect(settings.get().lastSeenAgyVersion).toBe('1.6.1')
    expect(host.agyUpgradeState().versionNotice).toBeNull()

    // Subsequent newer version must still notify normally.
    expect(host.recordActiveAgyVersion('1.6.2')).toEqual({
      version: '1.6.2',
      previousVersion: '1.6.1'
    })

    // Partially corrupted strings containing digits also reset cleanly instead of suppressing notices.
    settings.patch({ lastSeenAgyVersion: 'corrupt-99.0.0' })
    expect(host.recordActiveAgyVersion('1.6.2')).toBeNull()
    expect(settings.get().lastSeenAgyVersion).toBe('1.6.2')
    expect(host.recordActiveAgyVersion('1.6.3')).toEqual({
      version: '1.6.3',
      previousVersion: '1.6.2'
    })
  })
})

test('failed /usage refresh after a cached ok result does not broadcast failure, yet still marks logged-out and returns ok: false', async () => {
  const sent: HostBroadcast[] = []
  const settings = new AppSettingsStore(join(mkdtempSync(join(tmpdir(), 'usage-keep-')), 's.json'))
  let nextResult: AgyCliResult = {
    ok: true,
    command: 'usage',
    data: { groups: [] },
    text: '',
    fetchedAt: 100
  }
  const acp = {
    logout: vi.fn(async () => {}),
    authenticate: vi.fn(async () => {}),
    canCloseSession: true,
    newSession: vi.fn(async () => ({ sessionId: 'p', configOptions: [] })),
    closeSession: vi.fn(async () => {})
  }
  const host = new HostServices({
    settings,
    cli: { run: vi.fn(async () => nextResult), changelog: vi.fn() } as never,
    broadcast: (e) => sent.push(e),
    applyTheme: () => {},
    acp: () => acp
  })

  expect((await host.agyCli('usage', true)).ok).toBe(true)
  expect(sent.filter((e) => e.type === 'cli')).toHaveLength(1)

  nextResult = { ok: false, command: 'usage', reason: 'failed', text: 'offline', fetchedAt: 200 }
  const manual = await host.refreshRuntimeCatalog()
  expect(manual.ok).toBe(false)
  expect(manual.usage).toEqual(nextResult)
  expect(sent.filter((e) => e.type === 'cli')).toHaveLength(1)

  nextResult = {
    ok: false,
    command: 'usage',
    reason: 'logged-out',
    text: 'Authentication required',
    fetchedAt: 300
  }
  const loggedOutRes = await host.agyCli('usage', true)
  expect(loggedOutRes.ok).toBe(false)
  expect(host.agentInfo().loggedOut).toBe(true)
  expect(sent.filter((e) => e.type === 'cli')).toHaveLength(1)
  expect(sent).toContainEqual({ type: 'agent', info: null, loggedOut: true })

  // After explicit logout, a subsequent failure is allowed to broadcast (stale login cleared).
  await host.logout()
  nextResult = { ok: false, command: 'usage', reason: 'no-account-quota', text: '', fetchedAt: 400 }
  await host.agyCli('usage', true)
  expect(sent.filter((e) => e.type === 'cli')).toHaveLength(2)
})
