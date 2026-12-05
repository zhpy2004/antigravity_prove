import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { AcpClient } from '../../src/main/agy/acp-client'
import { HostBridgeServer } from '../../src/main/bridge/bridge-server'
import { FULL_ACCESS, withFullAccess } from '../../src/main/full-access'
import { routePermission } from '../../src/main/permissions'
import { PromptQueue } from '../../src/main/queue'
import { SessionConfigStore } from '../../src/main/session-config'
import { SessionManager } from '../../src/main/session-manager'
import type { ConfigOption, HostEvent, ManagerEvent } from '../../src/shared/types'

const FAKE = resolve(__dirname, '../fixtures/fake-agy.mjs')
const MCP_SCRIPT = resolve(__dirname, '../../resources/agyhost-mcp.mjs')

const MODE: ConfigOption = {
  id: 'mode',
  name: 'Mode',
  currentValue: 'default',
  options: [
    { value: 'default', name: 'Default' },
    { value: 'auto', name: 'Auto' },
    { value: 'plan', name: 'Plan' }
  ]
}

describe('withFullAccess', () => {
  test('adds the option to the mode list and is idempotent', () => {
    const once = withFullAccess([MODE], false)
    expect(once[0].options.map((o) => o.value)).toEqual(['default', 'auto', 'plan', FULL_ACCESS])
    expect(once[0].currentValue).toBe('default')
    expect(withFullAccess(once, false)).toEqual(once)
  })

  test('makes full access current while it is on', () => {
    expect(withFullAccess([MODE], true)[0].currentValue).toBe(FULL_ACCESS)
  })

  test('leaves other options alone, and a mode list without auto', () => {
    const model: ConfigOption = { id: 'model', name: 'Model', currentValue: 'a', options: [] }
    const noAuto: ConfigOption = { ...MODE, options: [MODE.options[0]] }
    expect(withFullAccess([model, noAuto], true)).toEqual([model, noAuto])
  })
})

describe('routePermission', () => {
  const p = {
    sessionId: 's',
    toolCall: { toolCallId: 't', name: 'run_command', kind: 'execute' },
    options: [
      { optionId: 'a', name: 'Allow', kind: 'allow_once' },
      { optionId: 'r', name: 'Reject', kind: 'reject_once' }
    ]
  } as never
  test('asks normally, allows under full access', () => {
    expect(routePermission(p, new Set())).toEqual({ action: 'ask' })
    expect(routePermission(p, new Set(), true)).toMatchObject({
      action: 'auto',
      outcome: { outcome: { optionId: 'a' } }
    })
  })
  test('without an allow option even full access asks', () => {
    const noAllow = { ...(p as object), options: [] } as never
    expect(routePermission(noAllow, new Set(), true)).toEqual({ action: 'ask' })
  })
})

describe('SessionManager full access', () => {
  let acp: AcpClient
  let bridge: HostBridgeServer
  let manager: SessionManager
  let store: SessionConfigStore
  let events: ManagerEvent[]
  let logFile: string

  beforeEach(async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fa-'))
    logFile = join(dir, 'fake.jsonl')
    process.env.FAKE_AGY_LOG = logFile
    acp = AcpClient.spawn(process.execPath, [FAKE])
    await acp.initialize()
    const queue = new PromptQueue(join(dir, 'queue.json'))
    queue.load()
    store = new SessionConfigStore(join(dir, 'session-config.json'))
    events = []
    bridge = new HostBridgeServer((k, t, a) => manager.handleBridgeCall(k, t, a))
    await bridge.start()
    manager = new SessionManager({
      acp,
      bridge,
      queue,
      nodeExecPath: process.execPath,
      mcpScriptPath: MCP_SCRIPT,
      configStore: store
    })
    manager.on('event', (e: ManagerEvent) => events.push(e))
  })
  afterEach(async () => {
    acp.dispose()
    await bridge.stop()
  })

  const hostEvents = (kind: HostEvent['kind']): HostEvent[] =>
    events.flatMap((e) => (e.type === 'host' && e.event.kind === kind ? [e.event] : []))
  const turnEnds = (): number => hostEvents('turn_end').length
  async function waitFor<T>(fn: () => T | undefined | false): Promise<T> {
    for (let i = 0; i < 800; i++) {
      const v = fn()
      if (v) return v
      await new Promise((r) => setTimeout(r, 10))
    }
    throw new Error('timed out waiting')
  }
  const sentModes = (): string[] =>
    (existsSync(logFile) ? readFileSync(logFile, 'utf8').trim().split('\n') : [])
      .map((l) => JSON.parse(l))
      .filter((m) => m.method === 'session/set_config_option' && m.params.configId === 'mode')
      .map((m) => m.params.value)

  test('new sessions offer full access, not on', async () => {
    const init = await manager.newSession('C:\\w')
    const mode = init.configOptions.find((o) => o.id === 'mode')
    expect(mode?.options.at(-1)?.value).toBe(FULL_ACCESS)
    expect(mode?.currentValue).toBe('default')
  })

  test('choosing it runs agy in auto and reports full access as the current mode', async () => {
    const { sessionId } = await manager.newSession('C:\\w')
    const opts = await manager.setConfig(sessionId, 'mode', FULL_ACCESS)
    expect(sentModes()).toEqual(['auto'])
    expect(opts?.find((o) => o.id === 'mode')?.currentValue).toBe(FULL_ACCESS)
    expect(store.get(sessionId)).toEqual({ mode: FULL_ACCESS })
  })

  test('requests are allowed without a card, and recorded as automatic', async () => {
    const { sessionId } = await manager.newSession('C:\\w')
    await manager.setConfig(sessionId, 'mode', FULL_ACCESS)
    manager.send(sessionId, 'needs-permission')
    await waitFor(() => turnEnds() === 1)
    const cards = hostEvents('permission') as Extract<HostEvent, { kind: 'permission' }>[]
    const resolved = hostEvents('permission_resolved') as Extract<
      HostEvent,
      { kind: 'permission_resolved' }
    >[]
    expect(cards).toHaveLength(1)
    expect(resolved).toEqual([
      { kind: 'permission_resolved', requestKey: cards[0].requestKey, resolution: 'auto' }
    ])
  })

  test('sensitive paths (.env) are allowed too, and recorded as automatic', async () => {
    const { sessionId } = await manager.newSession('C:\\w')
    await manager.setConfig(sessionId, 'mode', FULL_ACCESS)
    manager.send(sessionId, 'needs-permission-dotenv')
    await waitFor(() => turnEnds() === 1)
    expect(
      hostEvents('permission_resolved').map((e) => (e as { resolution: string }).resolution)
    ).toEqual(['auto'])
  })

  test('picking another mode ends it', async () => {
    const { sessionId } = await manager.newSession('C:\\w')
    await manager.setConfig(sessionId, 'mode', FULL_ACCESS)
    const opts = await manager.setConfig(sessionId, 'mode', 'plan')
    expect(opts?.find((o) => o.id === 'mode')?.currentValue).toBe('plan')
    manager.send(sessionId, 'needs-permission')
    await waitFor(() => hostEvents('permission').length === 1)
    // the card is open and waiting: nothing auto-allowed it
    expect(hostEvents('permission_resolved')).toEqual([])
    manager.cancel(sessionId)
  })

  test('a failed switch to full access leaves the session as it was', async () => {
    const { sessionId } = await manager.newSession('C:\\w')
    vi.spyOn(acp, 'setConfigOption').mockRejectedValueOnce(new Error('nope'))
    await expect(manager.setConfig(sessionId, 'mode', FULL_ACCESS)).rejects.toThrow('nope')
    manager.send(sessionId, 'needs-permission')
    await waitFor(() => hostEvents('permission').length === 1)
    expect(hostEvents('permission_resolved')).toEqual([])
    manager.cancel(sessionId)
  })

  test('after a reload the remembered full access is set up again', async () => {
    store.set('s-old', 'mode', FULL_ACCESS)
    const init = await manager.loadSession('s-old', 'C:\\w')
    expect(sentModes()).toEqual(['auto'])
    expect(init.configOptions.find((o) => o.id === 'mode')?.currentValue).toBe(FULL_ACCESS)
    manager.send('s-old', 'needs-permission')
    await waitFor(() => turnEnds() === 1)
    expect(
      hostEvents('permission_resolved').map((e) => (e as { resolution: string }).resolution)
    ).toEqual(['auto'])
  })
})
