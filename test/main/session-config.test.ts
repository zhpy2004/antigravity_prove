import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { AcpClient } from '../../src/main/agy/acp-client'
import { HostBridgeServer } from '../../src/main/bridge/bridge-server'
import { HostServices } from '../../src/main/host-services'
import { AppSettingsStore } from '../../src/main/app-settings'
import { OwnSessions } from '../../src/main/session-catalog'
import { PromptQueue } from '../../src/main/queue'
import { SessionConfigStore } from '../../src/main/session-config'
import { SessionManager } from '../../src/main/session-manager'

const FAKE = resolve(__dirname, '../fixtures/fake-agy.mjs')
const MCP_SCRIPT = resolve(__dirname, '../../resources/agyhost-mcp.mjs')

describe('SessionConfigStore', () => {
  test('remembers per-session values across instances', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'cfg-')), 'session-config.json')
    const a = new SessionConfigStore(file)
    a.set('s1', 'model', 'gemini-3.8-flash')
    a.set('s1', 'thought_level', 'low')
    a.set('s2', 'mode', 'plan')
    const b = new SessionConfigStore(file)
    expect(b.get('s1')).toEqual({ model: 'gemini-3.8-flash', thought_level: 'low' })
    expect(b.get('s2')).toEqual({ mode: 'plan' })
    expect(b.get('nope')).toBeUndefined()
  })

  test('lists the sessions it remembers something for', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'cfg-')), 'session-config.json')
    const a = new SessionConfigStore(file)
    expect(a.ids()).toEqual([])
    a.set('s1', 'model', 'x')
    a.set('s2', 'mode', 'plan')
    expect(new SessionConfigStore(file).ids().sort()).toEqual(['s1', 's2'])
  })

  test('a corrupt file starts empty', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'cfg-')), 'session-config.json')
    writeFileSync(file, '{oops', 'utf8')
    expect(new SessionConfigStore(file).get('s1')).toBeUndefined()
  })
})

describe('SessionManager re-applies remembered config after session/load', () => {
  let acp: AcpClient
  let bridge: HostBridgeServer
  let manager: SessionManager
  let store: SessionConfigStore
  let logFile: string
  let catalogUpdates: Array<{ configOptions?: unknown[]; tier?: unknown; commands?: unknown[] }>

  beforeEach(async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cfgmgr-'))
    logFile = join(dir, 'fake.jsonl')
    process.env.FAKE_AGY_LOG = logFile
    catalogUpdates = []
    acp = AcpClient.spawn(process.execPath, [FAKE])
    await acp.initialize()
    const queue = new PromptQueue(join(dir, 'queue.json'))
    queue.load()
    store = new SessionConfigStore(join(dir, 'session-config.json'))
    bridge = new HostBridgeServer((k, t, a) => manager.handleBridgeCall(k, t, a))
    await bridge.start()
    manager = new SessionManager({
      acp,
      bridge,
      queue,
      nodeExecPath: process.execPath,
      mcpScriptPath: MCP_SCRIPT,
      configStore: store,
      onCatalog: (u) => catalogUpdates.push(u)
    })
  })
  afterEach(async () => {
    acp.dispose()
    await bridge.stop()
  })

  const methods = () =>
    existsSync(logFile)
      ? readFileSync(logFile, 'utf8')
          .trim()
          .split('\n')
          .map((l) => JSON.parse(l))
      : []

  test('setConfig is remembered for the session', async () => {
    const { sessionId } = await manager.newSession('C:\\w')
    await manager.setConfig(sessionId, 'model', 'gemini-3.8-flash')
    expect(store.get(sessionId)).toEqual({ model: 'gemini-3.8-flash' })
  })

  test('after load, remembered values that differ are set again and reported', async () => {
    store.set('s-old', 'model', 'gemini-3.8-flash')
    store.set('s-old', 'thought_level', 'high') // same as agy's default: not re-sent
    const init = await manager.loadSession('s-old', 'C:\\w')
    const log = methods()
    const loadAt = log.findIndex((m) => m.method === 'session/load')
    const sets = log.filter((m) => m.method === 'session/set_config_option')
    expect(sets.map((m) => m.params)).toEqual([
      { sessionId: 's-old', configId: 'model', value: 'gemini-3.8-flash' }
    ])
    expect(log.indexOf(sets[0])).toBeGreaterThan(loadAt)
    expect(init.configOptions.find((o) => o.id === 'model')?.currentValue).toBe('gemini-3.8-flash')
  })

  test('setConfig hands back the option list agy answers with', async () => {
    const { sessionId } = await manager.newSession('C:\\w')
    const opts = await manager.setConfig(sessionId, 'model', 'claude-sonnet-4-6')
    const thought = opts?.find((o) => o.id === 'thought_level')
    expect(thought?.options.map((x) => x.value)).toEqual(['high'])
    expect(opts?.find((o) => o.id === 'model')?.currentValue).toBe('claude-sonnet-4-6')
  })

  test('after load, the model is set before the thinking level, and a level the new model lacks is skipped', async () => {
    // saved in the "wrong" order on purpose: thinking level first
    store.set('s-old', 'thought_level', 'low')
    store.set('s-old', 'model', 'claude-sonnet-4-6')
    const init = await manager.loadSession('s-old', 'C:\\w')
    const sets = methods().filter((m) => m.method === 'session/set_config_option')
    expect(sets.map((m) => m.params.configId)).toEqual(['model'])
    expect(init.configOptions.find((o) => o.id === 'thought_level')?.currentValue).toBe('high')
  })

  test('a remembered value agy no longer offers is skipped', async () => {
    store.set('s-old', 'model', 'retired-model')
    await manager.loadSession('s-old', 'C:\\w')
    expect(methods().filter((m) => m.method === 'session/set_config_option')).toEqual([])
  })

  test('after load, unknown dimensions are applied after model, thought_level, mode in deterministic order and absent values are skipped', async () => {
    const origLoad = acp.loadSession.bind(acp)
    const sentConfigs: Array<[string, string]> = []
    let liveOptions = [
      {
        id: 'model',
        name: 'Model',
        currentValue: 'gemini-4-hydrogen',
        options: [
          { value: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen' },
          { value: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash' }
        ]
      },
      {
        id: 'thought_level',
        name: 'Thought level',
        currentValue: 'high',
        options: [
          { value: 'high', name: 'High' },
          { value: 'max', name: 'max' }
        ]
      },
      {
        id: 'mode',
        name: 'Mode',
        currentValue: 'default',
        options: [
          { value: 'default', name: 'Default' },
          { value: 'plan', name: 'Plan' }
        ]
      },
      {
        id: 'speed',
        name: 'speed',
        currentValue: 'standard',
        options: [
          { value: 'standard', name: 'standard' },
          { value: 'fast', name: 'fast' }
        ]
      },
      {
        id: 'reasoning_budget',
        name: 'reasoning_budget',
        currentValue: 'auto',
        options: [
          { value: 'auto', name: 'auto' },
          { value: '16k', name: '16k' }
        ]
      }
    ]
    vi.spyOn(acp, 'loadSession').mockImplementation(async (...args) => {
      const base = await origLoad(...args)
      return { ...base, configOptions: liveOptions }
    })
    vi.spyOn(acp, 'setConfigOption').mockImplementation(async (_sid, id, value) => {
      sentConfigs.push([id, value])
      liveOptions = liveOptions.map((o) => (o.id === id ? { ...o, currentValue: value } : o))
      return liveOptions
    })

    // Deliberately save in reverse order including a removed extra value.
    store.set('s-old', 'speed', 'fast')
    store.set('s-old', 'mode', 'plan')
    store.set('s-old', 'reasoning_budget', '16k')
    store.set('s-old', 'removed_dim', 'gone')
    store.set('s-old', 'thought_level', 'max')
    store.set('s-old', 'model', 'gemini-3.8-flash')

    const init = await manager.loadSession('s-old', 'C:\\w')
    expect(sentConfigs).toEqual([
      ['model', 'gemini-3.8-flash'],
      ['thought_level', 'max'],
      ['mode', 'plan'],
      ['reasoning_budget', '16k'],
      ['speed', 'fast']
    ])
    expect(init.configOptions.find((o) => o.id === 'speed')?.currentValue).toBe('fast')
    expect(init.configOptions.find((o) => o.id === 'reasoning_budget')?.currentValue).toBe('16k')
  })

  test('nothing remembered: no extra calls', async () => {
    await manager.loadSession('s-old', 'C:\\w')
    expect(methods().filter((m) => m.method === 'session/set_config_option')).toEqual([])
  })

  test('newSession, loadSession, and config_option_update write back to onCatalog', async () => {
    const init = await manager.newSession('C:\\w')
    expect(catalogUpdates).toHaveLength(1)
    expect(catalogUpdates[0].configOptions?.length).toBeGreaterThan(0)

    await manager.loadSession('s-old', 'C:\\w')
    expect(catalogUpdates).toHaveLength(2)

    await manager.setConfig(init.sessionId, 'mode', 'full-access')
    const rawOpts = init.configOptions.map((o) =>
      o.id === 'mode' ? { ...o, currentValue: 'auto' } : o
    )
    acp.emit('update', init.sessionId, {
      sessionUpdate: 'config_option_update',
      configOptions: rawOpts
    })
    expect(catalogUpdates).toHaveLength(3)
    const mode = (catalogUpdates[2].configOptions as { id: string; currentValue: string }[])?.find(
      (o) => o.id === 'mode'
    )
    expect(mode?.currentValue).toBe('auto')
  })

  test('ACP catalog probe via fake-agy sends empty mcpServers, leaves own-sessions empty, and closes on hide', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'probe-'))
    const own = new OwnSessions(join(dir, 'own-sessions.json'))
    const settings = new AppSettingsStore(join(dir, 'app-settings.json'))
    const host = new HostServices({
      settings,
      cli: { run: vi.fn(), changelog: vi.fn() } as never,
      broadcast: () => {},
      applyTheme: () => {},
      acp: () => acp,
      probeCwd: dir
    })

    const catalog = await host.probeCatalog()
    expect(catalog?.configOptions.length).toBeGreaterThan(0)
    expect(own.ids().size).toBe(0)
    expect(settings.get().quotaProbeSessionId).toBeTruthy()

    const beforeHide = methods()
    const probeNew = beforeHide.find((m) => m.method === 'session/new')
    expect(probeNew?.params.cwd).toBe(dir)
    expect(probeNew?.params.mcpServers).toEqual([])
    expect(beforeHide.find((m) => m.method === 'session/close')).toBeUndefined()

    host.onWindowHide()
    await vi.waitFor(() =>
      expect(methods().find((m) => m.method === 'session/close')?.params.sessionId).toBe(
        settings.get().quotaProbeSessionId
      )
    )
  })
})
