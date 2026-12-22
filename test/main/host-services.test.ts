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
  await vi.waitFor(() =>
    expect(sent.some((e) => e.type === 'cli' && e.result.command === 'usage')).toBe(true)
  )
  expect(run).toHaveBeenCalledTimes(1)
  expect(run).toHaveBeenCalledWith('usage', { force: true })
  expect(sent.at(-1)).toEqual({ type: 'quota-refresh', state: 'idle' })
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

  test('loads persisted lastCatalog as startup fallback, keeps utility session warm until hide/dispose, and persists quotaProbeSessionId', async () => {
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
    // Utility session stays warm rather than closing immediately (ADR-0004).
    expect(acp.closeSession).not.toHaveBeenCalled()
    expect(settings.get().quotaProbeSessionId).toBe('probe-1')

    const mode = result?.configOptions.find((o) => o.id === 'mode')
    expect(mode?.currentValue).toBe('auto')
    expect(mode?.options.some((x) => x.value === 'full-access')).toBe(true)
    expect(result?.tier).toEqual({ name: 'Pro', id: 'g1-pro' })
    expect(result?.fetchedAt).toBe(5_000)
    expect(settings.get().lastCatalog).toEqual(result)
    expect(sent).toContainEqual({ type: 'catalog', catalog: result })

    // Hiding to tray closes the warm worker while keeping quotaProbeSessionId for next session/resume.
    host.onWindowHide()
    expect(acp.closeSession).toHaveBeenCalledTimes(1)
    expect(acp.closeSession).toHaveBeenCalledWith('probe-1')
    expect(settings.get().quotaProbeSessionId).toBe('probe-1')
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
    const cliRun = vi.fn(async () => ok('usage'))
    const host = new HostServices({
      settings,
      cli: { run: cliRun, changelog: vi.fn() } as never,
      broadcast: () => {},
      applyTheme: () => {},
      acp: () => acp,
      now: () => clock
    })

    host.recordCatalog({ configOptions: rawOptions })
    clock = 1_000 + TWELVE_HOURS - 1
    // Keep quota fresh so this test isolates the 12-hour catalog rule.
    const freshQuotaHost = new HostServices({
      settings: (() => {
        const s = new AppSettingsStore(join(mkdtempSync(join(tmpdir(), 'cat2-')), 's.json'))
        s.patch({
          lastCatalog: { configOptions: rawOptions, fetchedAt: 1_000 },
          lastQuota: {
            data: {
              groups: [
                {
                  name: 'G',
                  buckets: [{ id: 'w', name: 'Weekly', window: 'weekly', remaining_fraction: 0.5 }]
                }
              ]
            },
            text: '',
            fetchedAt: clock
          }
        })
        return s
      })(),
      cli: { run: cliRun, changelog: vi.fn() } as never,
      broadcast: () => {},
      applyTheme: () => {},
      acp: () => acp,
      now: () => clock
    })
    freshQuotaHost.setCatalogSurface('welcome')
    await freshQuotaHost.onForeground()
    expect(acp.newSession).not.toHaveBeenCalled()

    clock = 1_000 + TWELVE_HOURS
    freshQuotaHost.setCatalogSurface('session')
    await freshQuotaHost.onForeground()
    expect(acp.newSession).not.toHaveBeenCalled()

    freshQuotaHost.setCatalogSurface('settings')
    await freshQuotaHost.onForeground()
    expect(acp.newSession).toHaveBeenCalledTimes(1)
    expect(freshQuotaHost.runtimeCatalog()?.fetchedAt).toBe(clock)

    await freshQuotaHost.onForeground()
    expect(acp.newSession).toHaveBeenCalledTimes(1)
  })

  test('refreshRuntimeCatalog is decoupled from /usage and retains cached catalog on error', async () => {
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
    expect(cliRun).not.toHaveBeenCalled()
    expect(res.ok).toBe(true)
    expect(res.catalog?.configOptions.some((o) => o.id === 'speed')).toBe(true)

    // When probe fails, cached catalog is preserved and ok is false.
    failProbe = true
    const failed = await host.refreshRuntimeCatalog()
    expect(failed.ok).toBe(false)
    expect(failed.catalog).toEqual(res.catalog)
    expect(host.runtimeCatalog()).toEqual(res.catalog)
    expect(cliRun).not.toHaveBeenCalled()
  })

  test('refreshRuntimeCatalog succeeds independently even when no /usage result exists or CLI would fail', async () => {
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
    expect(res.ok).toBe(true)
    expect(res.catalog?.fetchedAt).toBe(7_000)
    expect(cliRun).not.toHaveBeenCalled()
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
  const manual = await host.agyCli('usage', true)
  expect(manual.ok).toBe(false)
  expect(manual).toEqual(nextResult)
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
  expect(sent.filter((e) => e.type === 'cli')).toHaveLength(2)
  expect(sent).toContainEqual({ type: 'cli', result: loggedOutRes })
  expect(sent).toContainEqual({ type: 'agent', info: null, loggedOut: true })

  // After explicit logout, a subsequent account-level failure also broadcasts.
  await host.logout()
  nextResult = { ok: false, command: 'usage', reason: 'no-account-quota', text: '', fetchedAt: 400 }
  const noQuotaRes = await host.agyCli('usage', true)
  expect(sent.filter((e) => e.type === 'cli')).toHaveLength(3)
  expect(sent).toContainEqual({ type: 'cli', result: noQuotaRes })
})

describe('warm ACP utility session and fast Account Quota refresh engine', () => {
  const baseUsage = {
    groups: [
      {
        name: 'Gemini Models',
        description: 'Models within this group: Gemini 4 Hydrogen, Gemini 3.8 Flash',
        buckets: [
          {
            id: 'gemini-weekly',
            name: 'Weekly Limit Remaining',
            window: 'weekly',
            remaining_fraction: 0.7,
            reset_time: '2026-12-27T08:53:45Z'
          }
        ]
      }
    ]
  }
  const rawOptions = [
    {
      id: 'model',
      name: 'Model',
      currentValue: 'gemini-3.8-flash',
      options: [{ value: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash' }]
    }
  ]

  test('hydrates lastQuota on cold start, returns it instantaneously, and clears persisted quota/session on logout, logged-out, and no-account-quota', async () => {
    const settings = new AppSettingsStore(join(mkdtempSync(join(tmpdir(), 'q-hyd-')), 's.json'))
    settings.patch({
      lastQuota: { data: baseUsage, text: 'cached', fetchedAt: 1_000 },
      quotaProbeSessionId: 'saved-util'
    })
    const clearCache = vi.fn()
    const cliRun = vi.fn(async () => ({
      ok: false as const,
      command: 'usage' as const,
      reason: 'timeout' as const,
      text: 'offline',
      fetchedAt: 2_000
    }))
    const acp = {
      logout: vi.fn(async () => {}),
      authenticate: vi.fn(async () => {}),
      canCloseSession: true,
      canResumeSession: true,
      resumeSession: vi.fn(async () => ({ sessionId: 'saved-util', configOptions: rawOptions })),
      closeSession: vi.fn(async () => {})
    }
    const sent: HostBroadcast[] = []
    const host = new HostServices({
      settings,
      cli: { run: cliRun, changelog: vi.fn(), clearCache } as never,
      broadcast: (e) => sent.push(e),
      applyTheme: () => {},
      acp: () => acp,
      now: () => 2_000
    })

    // Cold-start non-forced read returns cached lastQuota immediately without spawning CLI.
    const cold = await host.agyCli('usage', false)
    expect(cold).toEqual({
      ok: true,
      command: 'usage',
      data: baseUsage,
      text: 'cached',
      fetchedAt: 1_000
    })
    expect(cliRun).not.toHaveBeenCalled()

    // Transient timeout failure keeps persisted lastQuota and broadcasts quota-refresh error.
    await host.probeCatalog()
    const failed = await host.refreshAccountQuota(true)
    expect(failed.ok).toBe(false)
    expect(settings.get().lastQuota).toEqual({ data: baseUsage, text: 'cached', fetchedAt: 1_000 })
    expect(settings.get().quotaProbeSessionId).toBe('saved-util')
    expect(sent.at(-1)).toEqual({ type: 'quota-refresh', state: 'error' })

    // logout clears persisted lastQuota, quotaProbeSessionId, closes utility session, and clears CLI cache.
    await host.logout()
    expect(settings.get().lastQuota).toBeUndefined()
    expect(settings.get().quotaProbeSessionId).toBeUndefined()
    expect(acp.closeSession).toHaveBeenCalledWith('saved-util')
    expect(clearCache).toHaveBeenCalledTimes(1)

    // no-account-quota also clears persisted quota and utility session ID.
    settings.patch({
      lastQuota: { data: baseUsage, text: 'cached2', fetchedAt: 3_000 },
      quotaProbeSessionId: 'saved-util-2'
    })
    cliRun.mockResolvedValueOnce({
      ok: false,
      command: 'usage',
      reason: 'no-account-quota',
      text: '',
      fetchedAt: 4_000
    })
    await host.agyCli('usage', true)
    expect(settings.get().lastQuota).toBeUndefined()
    expect(settings.get().quotaProbeSessionId).toBeUndefined()
  })

  test('warms via session/resume, falls back to session/new when rejected (-32002), and reclaims worker on 15m idle and dispose', async () => {
    vi.useFakeTimers()
    try {
      const settings = new AppSettingsStore(join(mkdtempSync(join(tmpdir(), 'q-warm-')), 's.json'))
      settings.patch({ quotaProbeSessionId: 'missing-id' })
      const acp = {
        logout: vi.fn(async () => {}),
        authenticate: vi.fn(async () => {}),
        canCloseSession: true,
        canResumeSession: true,
        resumeSession: vi.fn(async () => {
          throw Object.assign(new Error('not found'), { code: -32002 })
        }),
        newSession: vi.fn(async () => ({ sessionId: 'fresh-util', configOptions: rawOptions })),
        closeSession: vi.fn(async () => {})
      }
      const host = new HostServices({
        settings,
        cli: { run: vi.fn(async () => ok('usage')), changelog: vi.fn() } as never,
        broadcast: () => {},
        applyTheme: () => {},
        acp: () => acp,
        probeCwd: 'C:\\agy-home',
        now: () => Date.now()
      })

      await host.probeCatalog()
      expect(acp.resumeSession).toHaveBeenCalledWith('missing-id', 'C:\\agy-home', [], '')
      expect(acp.newSession).toHaveBeenCalledWith('C:\\agy-home', [], '')
      expect(settings.get().quotaProbeSessionId).toBe('fresh-util')
      expect(acp.closeSession).not.toHaveBeenCalled()

      // Idle eviction after 15 minutes closes the worker while retaining quotaProbeSessionId.
      await vi.advanceTimersByTimeAsync(15 * 60_000)
      expect(acp.closeSession).toHaveBeenCalledTimes(1)
      expect(acp.closeSession).toHaveBeenCalledWith('fresh-util')
      expect(settings.get().quotaProbeSessionId).toBe('fresh-util')

      // Next wake resumes fresh-util; resetAgent closes cleanly without erasing ID.
      acp.resumeSession.mockResolvedValueOnce({
        sessionId: 'fresh-util',
        configOptions: rawOptions
      })
      await host.probeCatalog()
      expect(acp.resumeSession).toHaveBeenCalledTimes(2)
      expect(acp.resumeSession).toHaveBeenLastCalledWith('fresh-util', 'C:\\agy-home', [], '')
      host.resetAgent()
      expect(acp.closeSession).toHaveBeenCalledTimes(2)
      expect(settings.get().quotaProbeSessionId).toBe('fresh-util')

      host.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  test('runs zero-quota ACP /usage only when available_commands_update lists usage (including early arrival), merges, persists, and snapshots', async () => {
    const settings = new AppSettingsStore(join(mkdtempSync(join(tmpdir(), 'q-fast-')), 's.json'))
    settings.patch({
      lastQuota: { data: baseUsage, text: 'seed', fetchedAt: 1_000 },
      quotaProbeSessionId: 'u1'
    })
    const sent: HostBroadcast[] = []
    const record = vi.fn(() => true)
    const cliRun = vi.fn(async () => ok('usage'))
    const ref: { host?: HostServices } = {}
    const acp = {
      logout: vi.fn(async () => {}),
      authenticate: vi.fn(async () => {}),
      canCloseSession: true,
      canResumeSession: true,
      resumeSession: vi.fn(async () => {
        // Simulate available_commands_update arriving right before resumeSession resolves.
        ref.host!.onAcpUpdate('u1', {
          sessionUpdate: 'available_commands_update',
          availableCommands: [{ name: 'usage', description: 'Show usage' }]
        })
        return { sessionId: 'u1', configOptions: rawOptions }
      }),
      prompt: vi.fn(async () => {
        ref.host!.onAcpUpdate('u1', {
          sessionUpdate: 'agent_message_chunk',
          content: {
            type: 'text',
            text: '### Quota\n- **Gemini Models**\n  - Weekly Limit Remaining: 52% (resets 2026-12-27 08:53:45 UTC)\n'
          }
        })
        return { stopReason: 'end_turn' }
      }),
      closeSession: vi.fn(async () => {})
    }
    const host = new HostServices({
      settings,
      cli: { run: cliRun, changelog: vi.fn() } as never,
      broadcast: (e) => sent.push(e),
      applyTheme: () => {},
      usageSnapshots: { record, read: () => [] },
      acp: () => acp,
      now: () => 50_000
    })
    ref.host = host

    const res = await host.refreshAccountQuota(true)
    expect(acp.prompt).toHaveBeenCalledWith('u1', '/usage')
    expect(cliRun).not.toHaveBeenCalled()
    expect(res.ok).toBe(true)
    expect(settings.get().lastQuota?.fetchedAt).toBe(50_000)
    expect(record).toHaveBeenCalledWith({
      at: 50_000,
      buckets: [{ group: 'Gemini Models', window: 'weekly', remaining: 0.52 }]
    })
    expect(sent).toContainEqual({ type: 'quota-refresh', state: 'refreshing' })
    expect(sent).toContainEqual({ type: 'cli', result: res })
    expect(sent.at(-1)).toEqual({ type: 'quota-refresh', state: 'idle' })
  })

  test('never sends ACP /usage when usage command is absent (agy 1.5.9-1.5.30), unparseable, or reports unseen group; falls back to JSON CLI', async () => {
    const settings = new AppSettingsStore(join(mkdtempSync(join(tmpdir(), 'q-fb-')), 's.json'))
    settings.patch({
      lastQuota: { data: baseUsage, text: 'seed', fetchedAt: 1_000 },
      quotaProbeSessionId: 'u-old'
    })
    const ref: { host?: HostServices } = {}
    const cliRun = vi.fn(async () => ({
      ok: true as const,
      command: 'usage' as const,
      data: baseUsage,
      text: 'cli-fallback',
      fetchedAt: 9_000
    }))
    let promptMarkdown = ''
    const acp = {
      logout: vi.fn(async () => {}),
      authenticate: vi.fn(async () => {}),
      canCloseSession: true,
      canResumeSession: true,
      resumeSession: vi.fn(async () => ({ sessionId: 'u-old', configOptions: rawOptions })),
      prompt: vi.fn(async () => {
        ref.host!.onAcpUpdate('u-old', {
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: promptMarkdown }
        })
        return { stopReason: 'end_turn' }
      }),
      closeSession: vi.fn(async () => {})
    }
    const host = new HostServices({
      settings,
      cli: { run: cliRun, changelog: vi.fn() } as never,
      broadcast: () => {},
      applyTheme: () => {},
      acp: () => acp,
      now: () => 9_000
    })
    ref.host = host

    // Case 1: available_commands_update omits usage -> never calls acp.prompt.
    await host.probeCatalog()
    host.onAcpUpdate('u-old', {
      sessionUpdate: 'available_commands_update',
      availableCommands: [{ name: 'compact', description: 'Compact' }]
    })
    const r1 = await host.refreshAccountQuota(true)
    expect(acp.prompt).not.toHaveBeenCalled()
    expect(cliRun).toHaveBeenCalledTimes(1)
    expect(r1).toMatchObject({ ok: true, text: 'cli-fallback' })

    // Case 2: usage advertised, but Markdown is unparseable -> falls back to JSON CLI.
    host.onAcpUpdate('u-old', {
      sessionUpdate: 'available_commands_update',
      availableCommands: [{ name: 'usage', description: 'Usage' }]
    })
    promptMarkdown = '### Quota\nQuota info unavailable'
    const r2 = await host.refreshAccountQuota(true)
    expect(acp.prompt).toHaveBeenCalledTimes(1)
    expect(cliRun).toHaveBeenCalledTimes(2)
    expect(r2).toMatchObject({ ok: true, text: 'cli-fallback' })

    // Case 3: unseen group name -> falls back to JSON CLI.
    promptMarkdown = '### Quota\n- **New Vendor**\n  - Weekly Limit Remaining: 90%'
    const r3 = await host.refreshAccountQuota(true)
    expect(acp.prompt).toHaveBeenCalledTimes(2)
    expect(cliRun).toHaveBeenCalledTimes(3)
    expect(r3).toMatchObject({ ok: true, text: 'cli-fallback' })
  })

  test('onForeground triggers silent fast quota refresh when >= 60 s elapsed, and ingestSessionUsageMarkdown merges or falls back', async () => {
    const settings = new AppSettingsStore(join(mkdtempSync(join(tmpdir(), 'q-fg-')), 's.json'))
    let clock = 10_000
    settings.patch({
      lastQuota: { data: baseUsage, text: 'seed', fetchedAt: clock },
      lastCatalog: { configOptions: rawOptions, fetchedAt: clock },
      quotaProbeSessionId: 'u-fg'
    })
    const sent: HostBroadcast[] = []
    const cliRun = vi.fn(async () => ({
      ok: true as const,
      command: 'usage' as const,
      data: baseUsage,
      text: 'cli',
      fetchedAt: clock
    }))
    const ref: { host?: HostServices } = {}
    const acp = {
      logout: vi.fn(async () => {}),
      authenticate: vi.fn(async () => {}),
      canCloseSession: true,
      canResumeSession: true,
      resumeSession: vi.fn(async () => {
        ref.host!.onAcpUpdate('u-fg', {
          sessionUpdate: 'available_commands_update',
          availableCommands: [{ name: 'usage', description: 'Usage' }]
        })
        return { sessionId: 'u-fg', configOptions: rawOptions }
      }),
      prompt: vi.fn(async () => {
        ref.host!.onAcpUpdate('u-fg', {
          sessionUpdate: 'agent_message_chunk',
          content: {
            type: 'text',
            text: '### Quota\n- **Gemini Models**\n  - Weekly Limit Remaining: 61%\n'
          }
        })
        return { stopReason: 'end_turn' }
      }),
      closeSession: vi.fn(async () => {})
    }
    const host = new HostServices({
      settings,
      cli: { run: cliRun, changelog: vi.fn() } as never,
      broadcast: (e) => sent.push(e),
      applyTheme: () => {},
      acp: () => acp,
      now: () => clock
    })
    ref.host = host

    // < 60 s elapsed: skipped.
    clock += 59_000
    await host.onForeground()
    expect(acp.prompt).not.toHaveBeenCalled()

    // >= 60 s elapsed: triggers silent fast refresh.
    clock += 2_000
    await host.onForeground()
    await vi.waitFor(() => expect(acp.prompt).toHaveBeenCalledTimes(1))
    await vi.waitFor(() => expect(settings.get().lastQuota?.fetchedAt).toBe(clock))

    // ingestSessionUsageMarkdown merges valid markdown without calling CLI.
    clock += 5_000
    expect(
      host.ingestSessionUsageMarkdown(
        '### Quota\n- **Gemini Models**\n  - Weekly Limit Remaining: 44%\n',
        clock
      )
    ).toBe(true)
    expect(settings.get().lastQuota?.fetchedAt).toBe(clock)
    expect(cliRun).not.toHaveBeenCalled()

    // ingestSessionUsageMarkdown triggers refreshAccountQuota(true) when unparseable.
    expect(host.ingestSessionUsageMarkdown('not quota output', clock + 1_000)).toBe(false)
    await vi.waitFor(() => expect(acp.prompt).toHaveBeenCalledTimes(2))
  })

  test('onManagerEvent routes turn_end usageCommandText through ingestSessionUsageMarkdown, skips empty skipQuotaRefresh, and falls back when unparseable', async () => {
    const settings = new AppSettingsStore(join(mkdtempSync(join(tmpdir(), 'q-mgr-')), 's.json'))
    const clock = 20_000
    settings.patch({
      lastQuota: { data: baseUsage, text: 'seed', fetchedAt: 1_000 }
    })
    const sent: HostBroadcast[] = []
    const cliRun = vi.fn(async () => ({
      ok: true as const,
      command: 'usage' as const,
      data: baseUsage,
      text: 'cli-fallback',
      fetchedAt: clock
    }))
    const host = new HostServices({
      settings,
      cli: { run: cliRun, changelog: vi.fn() } as never,
      broadcast: (e) => sent.push(e),
      applyTheme: () => {},
      now: () => clock
    })

    // Valid usageCommandText merges directly without calling CLI refresh.
    host.onManagerEvent({
      sessionId: 's1',
      type: 'host',
      event: {
        kind: 'turn_end',
        result: { stopReason: 'end_turn' },
        skipQuotaRefresh: true,
        usageCommandText:
          '### Quota\n- **Gemini Models**\n  - Weekly Limit Remaining: 52% (resets 2026-12-27 08:53:45 UTC)\n'
      }
    })
    expect(cliRun).not.toHaveBeenCalled()
    expect(settings.get().lastQuota?.fetchedAt).toBe(clock)
    expect(settings.get().lastQuota?.text).toContain('52%')
    expect(sent).toContainEqual(
      expect.objectContaining({ type: 'cli', result: expect.objectContaining({ ok: true }) })
    )
    expect(sent.filter((e) => e.type === 'quota-refresh')).toEqual([])

    // skipQuotaRefresh without usageCommandText does nothing.
    sent.length = 0
    host.onManagerEvent({
      sessionId: 's1',
      type: 'host',
      event: {
        kind: 'turn_end',
        result: { stopReason: 'cancelled' },
        skipQuotaRefresh: true
      }
    })
    await new Promise((r) => setTimeout(r, 30))
    expect(cliRun).not.toHaveBeenCalled()
    expect(sent).toEqual([])

    // Unparseable usageCommandText safely falls back to refreshAccountQuota(true).
    host.onManagerEvent({
      sessionId: 's1',
      type: 'host',
      event: {
        kind: 'turn_end',
        result: { stopReason: 'end_turn' },
        skipQuotaRefresh: true,
        usageCommandText: 'Quota info unavailable'
      }
    })
    await vi.waitFor(() => expect(cliRun).toHaveBeenCalledTimes(1))
    expect(cliRun).toHaveBeenCalledWith('usage', { force: true })

    // Normal turn_end still forces a quota refresh.
    host.onManagerEvent({
      sessionId: 's1',
      type: 'host',
      event: { kind: 'turn_end', result: { stopReason: 'end_turn' } }
    })
    await vi.waitFor(() => expect(cliRun).toHaveBeenCalledTimes(2))
  })

  test('review fixes: account-switch clearing resets refreshing state, blocks stale pre-logout ok leaks, and fails queued pendingForce cleanly', async () => {
    const settings = new AppSettingsStore(join(mkdtempSync(join(tmpdir(), 'q-rev1-')), 's.json'))
    settings.patch({
      lastQuota: { data: baseUsage, text: 'old-account', fetchedAt: 1_000 },
      quotaProbeSessionId: 'old-util'
    })
    let resolveCli!: (r: {
      ok: true
      command: 'usage'
      data: unknown
      text: string
      fetchedAt: number
    }) => void
    const cliRun = vi.fn(
      () =>
        new Promise<{
          ok: true
          command: 'usage'
          data: unknown
          text: string
          fetchedAt: number
        }>((resolve) => {
          resolveCli = resolve
        })
    )
    const acp = {
      logout: vi.fn(async () => {}),
      authenticate: vi.fn(async () => {}),
      canCloseSession: true,
      canResumeSession: true,
      resumeSession: vi.fn(async () => ({ sessionId: 'old-util', configOptions: rawOptions })),
      closeSession: vi.fn(async () => {})
    }
    const sent: HostBroadcast[] = []
    const host = new HostServices({
      settings,
      cli: { run: cliRun, changelog: vi.fn(), clearCache: vi.fn() } as never,
      broadcast: (e) => sent.push(e),
      applyTheme: () => {},
      acp: () => acp,
      now: () => 5_000
    })

    // Start a CLI-backed refresh and queue a forced refresh behind it.
    const inFlight = host.syncAccountQuotaFromCli()
    const queuedForce = host.refreshAccountQuota(true)
    expect(sent).toContainEqual({ type: 'quota-refresh', state: 'refreshing' })

    // logout clears quota state AND resets quota-refresh back to idle.
    await host.logout()
    expect(sent).toContainEqual({ type: 'quota-refresh', state: 'idle' })
    expect(sent.at(-1)).toEqual({ type: 'agent', info: null, loggedOut: true })
    expect(settings.get().lastQuota).toBeUndefined()
    expect(settings.get().quotaProbeSessionId).toBeUndefined()

    // Late pre-logout ok: true result must NOT leak, persist, or clear loggedOut.
    resolveCli({
      ok: true,
      command: 'usage',
      data: baseUsage,
      text: 'stale-leak',
      fetchedAt: 9_000
    })
    const [, queuedRes] = await Promise.all([inFlight, queuedForce])
    expect(queuedRes).toMatchObject({ ok: false, command: 'usage', reason: 'failed', text: '' })
    expect(host.agentInfo().loggedOut).toBe(true)
    expect(settings.get().lastQuota).toBeUndefined()
    expect(sent.filter((e) => e.type === 'cli')).toEqual([])

    // authenticate() also clears any previous account quota and utility session ID.
    settings.patch({
      lastQuota: { data: baseUsage, text: 'acct-a', fetchedAt: 10_000 },
      quotaProbeSessionId: 'acct-a-util'
    })
    await host.authenticate('oauth-personal')
    expect(settings.get().lastQuota).toBeUndefined()
    expect(settings.get().quotaProbeSessionId).toBeUndefined()
    expect(host.agentInfo().loggedOut).toBe(false)
  })

  test('review fixes: evictUtilitySession preserves one-shot catalog probe, clears in-flight warm probe, and evicts hung/throwing ACP /usage', async () => {
    const settings = new AppSettingsStore(join(mkdtempSync(join(tmpdir(), 'q-rev2-')), 's.json'))
    settings.patch({
      lastQuota: { data: baseUsage, text: 'seed', fetchedAt: 1_000 },
      quotaProbeSessionId: 'u-live'
    })
    const ref: { host?: HostServices } = {}
    let resolveOneShot!: (init: { sessionId: string; configOptions: typeof rawOptions }) => void
    let failPrompt = true
    const acp = {
      logout: vi.fn(async () => {}),
      authenticate: vi.fn(async () => {}),
      canCloseSession: true,
      canResumeSession: true,
      resumeSession: vi.fn(async () => {
        ref.host!.onAcpUpdate('u-live', {
          sessionUpdate: 'available_commands_update',
          availableCommands: [{ name: 'usage', description: 'Usage' }]
        })
        return { sessionId: 'u-live', configOptions: rawOptions }
      }),
      newSession: vi.fn(
        () =>
          new Promise<{ sessionId: string; configOptions: typeof rawOptions }>((resolve) => {
            resolveOneShot = resolve
          })
      ),
      prompt: vi.fn(async () => {
        if (failPrompt) {
          ref.host!.onAcpUpdate('u-live', {
            sessionUpdate: 'agent_message_chunk',
            content: { text: '### Quota\npartial-token=SECRET' }
          })
          throw new Error('worker wedged')
        }
        // content.type omitted + ANSI + cross-chunk secret safe
        ref.host!.onAcpUpdate('u-live', {
          sessionUpdate: 'agent_message_chunk',
          content: { text: '\u001b[32m### Quota\n- **Gemini Models**\n' }
        })
        ref.host!.onAcpUpdate('u-live', {
          sessionUpdate: 'agent_message_chunk',
          content: { text: '  - Weekly Limit Remaining: 66%\n' }
        })
        return { stopReason: 'end_turn' }
      }),
      closeSession: vi.fn(async () => {})
    }
    const cliRun = vi.fn(async () => ({
      ok: true as const,
      command: 'usage' as const,
      data: baseUsage,
      text: 'cli-after-err',
      fetchedAt: 5_000
    }))
    const host = new HostServices({
      settings,
      cli: { run: cliRun, changelog: vi.fn() } as never,
      broadcast: () => {},
      applyTheme: () => {},
      acp: () => acp,
      now: () => 5_000
    })
    ref.host = host

    // Warm utility session first, then launch a one-shot catalog probe.
    await host.probeCatalog()
    const oneShot = host.refreshRuntimeCatalog()
    await vi.waitFor(() => expect(acp.newSession).toHaveBeenCalledTimes(1))

    // Throwing ACP /usage evicts the broken utility session without cancelling oneShot.
    const fallback = await host.refreshAccountQuota(true)
    expect(fallback).toMatchObject({ ok: true, text: 'cli-after-err' })
    expect(acp.closeSession).toHaveBeenCalledWith('u-live')

    resolveOneShot({ sessionId: 'oneshot-1', configOptions: rawOptions })
    expect((await oneShot).ok).toBe(true)

    // Next refresh re-warms via session/resume and parses chunks with omitted content.type.
    failPrompt = false
    const fast = await host.refreshAccountQuota(true)
    expect(acp.resumeSession).toHaveBeenCalledTimes(2)
    expect(fast.ok).toBe(true)
    expect(settings.get().lastQuota?.text).toContain('66%')
    expect(settings.get().lastQuota?.text).not.toContain('SECRET')
  })

  test('review fixes: evicting during warmUtilitySession lets the next probe start fresh instead of joining a dead promise', async () => {
    const settings = new AppSettingsStore(join(mkdtempSync(join(tmpdir(), 'q-rev3-')), 's.json'))
    let resolveFirst!: (init: { sessionId: string; configOptions: typeof rawOptions }) => void
    const acp = {
      logout: vi.fn(async () => {}),
      authenticate: vi.fn(async () => {}),
      canCloseSession: true,
      canResumeSession: true,
      newSession: vi
        .fn()
        .mockImplementationOnce(
          () =>
            new Promise<{ sessionId: string; configOptions: typeof rawOptions }>((resolve) => {
              resolveFirst = resolve
            })
        )
        .mockResolvedValueOnce({ sessionId: 'fresh-2', configOptions: rawOptions }),
      closeSession: vi.fn(async () => {})
    }
    const host = new HostServices({
      settings,
      cli: { run: vi.fn(async () => ok('usage')), changelog: vi.fn() } as never,
      broadcast: () => {},
      applyTheme: () => {},
      acp: () => acp
    })

    const deadWarm = host.probeCatalog()
    host.onWindowHide()
    const freshWarm = host.probeCatalog()
    expect(acp.newSession).toHaveBeenCalledTimes(2)
    resolveFirst({ sessionId: 'dead-1', configOptions: rawOptions })
    await deadWarm
    expect(acp.closeSession).toHaveBeenCalledWith('dead-1')
    expect((await freshWarm)?.configOptions).toEqual(rawOptions)
    expect(settings.get().quotaProbeSessionId).toBe('fresh-2')
  })

  test('review fixes: slow syncAccountQuotaFromCli does not overwrite a fresher fast in-session /usage reading', async () => {
    const settings = new AppSettingsStore(join(mkdtempSync(join(tmpdir(), 'q-rev4-')), 's.json'))
    settings.patch({
      lastQuota: { data: baseUsage, text: 'seed', fetchedAt: 1_000 }
    })
    let resolveCli!: (r: {
      ok: true
      command: 'usage'
      data: unknown
      text: string
      fetchedAt: number
    }) => void
    const cliRun = vi.fn(
      () =>
        new Promise<{
          ok: true
          command: 'usage'
          data: unknown
          text: string
          fetchedAt: number
        }>((resolve) => {
          resolveCli = resolve
        })
    )
    const sent: HostBroadcast[] = []
    let clock = 2_000
    const host = new HostServices({
      settings,
      cli: { run: cliRun, changelog: vi.fn() } as never,
      broadcast: (e) => sent.push(e),
      applyTheme: () => {},
      now: () => clock
    })

    const startup = host.syncAccountQuotaFromCli()
    expect(sent).toContainEqual({ type: 'quota-refresh', state: 'refreshing' })

    // In-session /usage delivers a fresher reading (33%) before slow startup CLI resolves (70%).
    clock = 4_000
    expect(
      host.ingestSessionUsageMarkdown(
        '### Quota\n- **Gemini Models**\n  - Weekly Limit Remaining: 33%\n',
        clock
      )
    ).toBe(true)

    clock = 7_000
    resolveCli({ ok: true, command: 'usage', data: baseUsage, text: 'stale-cli', fetchedAt: clock })
    const res = await startup
    expect(res.ok).toBe(true)
    expect(settings.get().lastQuota?.text).toContain('33%')
    expect(settings.get().lastQuota?.fetchedAt).toBe(4_000)
    expect(sent.at(-1)).toEqual({ type: 'quota-refresh', state: 'idle' })
  })
})
