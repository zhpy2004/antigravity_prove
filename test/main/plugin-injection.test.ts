import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FeatureService } from '../../src/main/plugins/feature-service'
import { PluginHost } from '../../src/main/plugins/plugin-host'
import { SessionFeatureStore } from '../../src/main/plugins/session-features'
import type { MainPlugin } from '../../src/main/plugins/types'
import { SYSTEM_PROMPT_APPEND, buildAgyhostServer } from '../../src/main/bridge/system-prompt'
import { SessionManager } from '../../src/main/session-manager'
import { shouldNotify } from '../../src/main/notify'
import { DEFAULT_SETTINGS } from '../../src/shared/app-settings'
import { fakeMain, resetFakeCalls } from '../fixtures/plugins/fake.main'
import type {
  McpServerSpec,
  PermissionOutcome,
  RequestPermissionParams
} from '../../src/shared/types'

/** A plugin whose tool handler throws. */
const throwingMain: MainPlugin = {
  manifest: {
    id: 'thrower',
    name: { zh: '会抛错', en: 'Thrower' },
    version: '0.0.0',
    description: { zh: '工具会抛错', en: 'Tool throws' }
  },
  activate() {
    /* nothing to set up */
  },
  features: [
    {
      id: 'go',
      label: { zh: '去', en: 'Go' },
      defaultOn: () => true,
      prompt: 'THROWER_PROMPT',
      tools: [{ name: 'go', description: 'x', inputSchema: { type: 'object' } }]
    }
  ],
  tools: {
    go: () => {
      throw new Error('tool exploded')
    }
  }
}

const dirs: string[] = []
let acp: EventEmitter & Record<string, any>
let newCalls: { cwd: string; servers: McpServerSpec[]; prompt: string }[]
let loadCalls: { sessionId: string; servers: McpServerSpec[]; prompt: string }[]
let store: SessionFeatureStore
let service: FeatureService
let manager: SessionManager
let nextId: number
let permHandler: (p: RequestPermissionParams) => Promise<PermissionOutcome>

async function setup(plugins: MainPlugin[] = [fakeMain]): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'plugin-injection-'))
  dirs.push(dir)
  resetFakeCalls()
  const host = new PluginHost({
    plugins,
    dataDir: join(dir, 'plugins'),
    isEnabled: () => true,
    broadcast: () => {},
    send: async () => 'sent',
    appWindow: () => null,
    sessionCwd: () => null
  })
  await host.start()
  store = new SessionFeatureStore(join(dir, 'session-features.json'))
  service = new FeatureService({ host, store })
  newCalls = []
  loadCalls = []
  nextId = 1
  acp = Object.assign(new EventEmitter(), {
    onPermissionRequest: (fn: typeof permHandler) => {
      permHandler = fn
    },
    newSession: async (cwd: string, servers: McpServerSpec[], prompt: string) => {
      newCalls.push({ cwd, servers, prompt })
      return { sessionId: `s${nextId++}`, configOptions: [] }
    },
    loadSession: async (
      sessionId: string,
      _cwd: string,
      servers: McpServerSpec[],
      prompt: string
    ) => {
      loadCalls.push({ sessionId, servers, prompt })
      return { sessionId, configOptions: [] }
    }
  })
  let keys = 0
  const bridge = {
    url: 'http://127.0.0.1:1',
    registerSession: () => ({ hostKey: `k${++keys}`, token: 't' }),
    unregisterSession: () => {}
  }
  manager = new SessionManager({
    acp: acp as never,
    bridge: bridge as never,
    queue: { list: () => [] } as never,
    nodeExecPath: 'node',
    mcpScriptPath: 'agyhost-mcp.mjs',
    plugins: service
  })
}

afterEach(() => {
  manager?.dispose()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

const envOf = (spec: McpServerSpec, name: string): string | undefined =>
  spec.env.find((e) => e.name === name)?.value
const hostKeyOf = (spec: McpServerSpec): string => envOf(spec, 'AGY_HOST_SESSION_KEY')!

describe('plugin features in new / loaded sessions', () => {
  test('feature off: no prompt and no tool', async () => {
    await setup()
    await manager.newSession('C:/p')
    expect(newCalls[0].prompt).toBe(SYSTEM_PROMPT_APPEND)
    expect(envOf(newCalls[0].servers[0], 'AGY_HOST_EXTRA_TOOLS')).toBeUndefined()
  })

  test('feature on: prompt appended and tool passed', async () => {
    await setup()
    const { sessionId } = await manager.newSession('C:/p', { 'fake.note': true })
    const { prompt, servers } = newCalls[0]
    expect(prompt.startsWith(SYSTEM_PROMPT_APPEND)).toBe(true)
    expect(prompt).toContain('FAKE_NOTE_PROMPT')
    const tools = JSON.parse(envOf(servers[0], 'AGY_HOST_EXTRA_TOOLS')!)
    expect(tools).toHaveLength(1)
    expect(tools[0].name).toBe('fake_note')
    expect(store.get(sessionId)).toEqual({ 'fake.note': true })
  })

  test('load uses remembered features', async () => {
    await setup()
    store.set('old', { 'fake.note': true })
    await manager.loadSession('old', 'C:/p')
    expect(loadCalls[0].prompt).toContain('FAKE_NOTE_PROMPT')
    const tools = JSON.parse(envOf(loadCalls[0].servers[0], 'AGY_HOST_EXTRA_TOOLS')!)
    expect(tools.map((t: { name: string }) => t.name)).toEqual(['fake_note'])
  })

  test('load without remembered features falls back to the default (off)', async () => {
    await setup()
    await manager.loadSession('old', 'C:/p')
    expect(loadCalls[0].prompt).toBe(SYSTEM_PROMPT_APPEND)
    expect(envOf(loadCalls[0].servers[0], 'AGY_HOST_EXTRA_TOOLS')).toBeUndefined()
  })

  test('a plugin that is not active contributes nothing, and its stored choice survives', async () => {
    await setup([])
    store.set('old', { 'fake.note': true })
    await manager.newSession('C:/p', { 'fake.note': true })
    expect(newCalls[0].prompt).toBe(SYSTEM_PROMPT_APPEND)
    expect(envOf(newCalls[0].servers[0], 'AGY_HOST_EXTRA_TOOLS')).toBeUndefined()
    expect(store.get('old')).toEqual({ 'fake.note': true })
  })

  test('without a plugin port the session is built as before', async () => {
    await setup()
    const plain = new SessionManager({
      acp: acp as never,
      bridge: {
        url: 'http://x',
        registerSession: () => ({ hostKey: 'p', token: 't' }),
        unregisterSession: () => {}
      } as never,
      queue: { list: () => [] } as never,
      nodeExecPath: 'node',
      mcpScriptPath: 'agyhost-mcp.mjs'
    })
    await plain.newSession('C:/p', { 'fake.note': true })
    expect(newCalls[0].prompt).toBe(SYSTEM_PROMPT_APPEND)
    expect(envOf(newCalls[0].servers[0], 'AGY_HOST_EXTRA_TOOLS')).toBeUndefined()
    plain.dispose()
  })
})

describe('buildAgyhostServer extra tools', () => {
  const base = {
    nodeExecPath: 'node',
    scriptPath: 's.mjs',
    bridgeUrl: 'http://127.0.0.1:1',
    hostKey: 'k',
    token: 't'
  }
  const tool = (description: string) => ({ name: 'x_y', description, inputSchema: {} })

  test('empty or missing extra tools add no variable', () => {
    expect(envOf(buildAgyhostServer(base), 'AGY_HOST_EXTRA_TOOLS')).toBeUndefined()
    expect(envOf(buildAgyhostServer({ ...base, extraTools: [] }), 'AGY_HOST_EXTRA_TOOLS')).toBe(
      undefined
    )
  })

  test('extra tools travel as JSON', () => {
    const t = tool('d')
    const spec = buildAgyhostServer({ ...base, extraTools: [t] })
    expect(JSON.parse(envOf(spec, 'AGY_HOST_EXTRA_TOOLS')!)).toEqual([t])
  })

  test('throws when the JSON is longer than 16 000 characters', () => {
    const fits = [tool('a'.repeat(15_900))]
    expect(JSON.stringify(fits).length).toBeLessThanOrEqual(16_000)
    expect(() => buildAgyhostServer({ ...base, extraTools: fits })).not.toThrow()
    const tooBig = [tool('a'.repeat(16_000))]
    expect(() => buildAgyhostServer({ ...base, extraTools: tooBig })).toThrow(/16000|too large/i)
  })

  test('an oversized tool list fails the session start and releases the bridge registration', async () => {
    const big: MainPlugin = {
      ...fakeMain,
      manifest: { ...fakeMain.manifest, id: 'big' },
      features: [
        {
          id: 'f',
          label: { zh: 'f', en: 'f' },
          defaultOn: () => true,
          prompt: 'p',
          tools: [tool('a'.repeat(17_000))]
        }
      ],
      tools: {}
    }
    await setup([big])
    const unregistered: string[] = []
    const m = new SessionManager({
      acp: acp as never,
      bridge: {
        url: 'http://x',
        registerSession: () => ({ hostKey: 'bk', token: 't' }),
        unregisterSession: (k: string) => unregistered.push(k)
      } as never,
      queue: { list: () => [] } as never,
      nodeExecPath: 'node',
      mcpScriptPath: 'x.mjs',
      plugins: service
    })
    await expect(m.newSession('C:/p')).rejects.toThrow()
    expect(unregistered).toEqual(['bk'])
    expect(newCalls).toEqual([])
    m.dispose()
  })
})

describe('plugin tool calls', () => {
  test('plugin tool calls reach the plugin', async () => {
    await setup()
    const { sessionId } = await manager.newSession('C:/p', { 'fake.note': true })
    const key = hostKeyOf(newCalls[0].servers[0])
    await expect(manager.handleBridgeCall(key, 'fake_note', { a: 1 })).resolves.toEqual({
      got: { a: 1 },
      sessionId
    })
  })

  test('plugin tool refused when its feature is off', async () => {
    await setup()
    await manager.newSession('C:/p')
    const key = hostKeyOf(newCalls[0].servers[0])
    await expect(manager.handleBridgeCall(key, 'fake_note', { a: 1 })).rejects.toThrow(
      /not enabled/
    )
  })

  test('plugin tool error returns an error result', async () => {
    await setup([throwingMain])
    await manager.newSession('C:/p')
    const key = hostKeyOf(newCalls[0].servers[0])
    await expect(manager.handleBridgeCall(key, 'thrower_go', {})).rejects.toThrow('tool exploded')
  })

  test('unknown tool still rejects', async () => {
    await setup()
    await manager.newSession('C:/p', { 'fake.note': true })
    const key = hostKeyOf(newCalls[0].servers[0])
    await expect(manager.handleBridgeCall(key, 'nope', {})).rejects.toThrow('unknown tool: nope')
    await expect(manager.handleBridgeCall(key, 'fake_other', {})).rejects.toThrow(
      'unknown tool: fake_other'
    )
  })

  test('a plugin tool name is not reachable when the plugin is not active', async () => {
    await setup([])
    await manager.newSession('C:/p')
    const key = hostKeyOf(newCalls[0].servers[0])
    await expect(manager.handleBridgeCall(key, 'fake_note', {})).rejects.toThrow(
      'unknown tool: fake_note'
    )
  })
})

describe('FeatureService', () => {
  test('resolve order: stored beats initial beats the default; only active plugins appear', async () => {
    await setup([fakeMain, throwingMain])
    expect(service.resolve(null)).toEqual({ 'fake.note': false, 'thrower.go': true })
    expect(service.resolve(null, { 'fake.note': true })).toEqual({
      'fake.note': true,
      'thrower.go': true
    })
    store.set('s1', { 'fake.note': false, 'thrower.go': false })
    expect(service.resolve('s1', { 'fake.note': true, 'thrower.go': true })).toEqual({
      'fake.note': false,
      'thrower.go': false
    })
    expect(service.resolve('unknown-session')).toEqual({ 'fake.note': false, 'thrower.go': true })
  })

  test('remember keeps stored choices of plugins that are currently inactive', async () => {
    await setup()
    store.set('s1', { 'gone.x': true })
    service.remember('s1', { 'fake.note': true })
    expect(store.get('s1')).toEqual({ 'gone.x': true, 'fake.note': true })
  })

  test('contributions: prompts in plugin order separated by a blank line, tools prefixed', async () => {
    await setup([fakeMain, throwingMain])
    const c = service.contributions({ 'fake.note': true, 'thrower.go': true })
    expect(c.promptAppend).toBe('FAKE_NOTE_PROMPT\n\nTHROWER_PROMPT')
    expect(c.tools.map((t) => t.name)).toEqual(['fake_note', 'thrower_go'])
    expect(service.contributions({ 'fake.note': false })).toEqual({ promptAppend: '', tools: [] })
  })

  test('list reports label and on-state per feature', async () => {
    await setup()
    store.set('s1', { 'fake.note': true })
    expect(service.list('s1')).toEqual([
      {
        key: 'fake.note',
        pluginId: 'fake',
        featureId: 'note',
        label: { zh: '笔记', en: 'Note' },
        on: true
      }
    ])
    expect(service.list(null)[0].on).toBe(false)
  })

  test('hasTool uses prefixed names', async () => {
    await setup()
    expect(service.hasTool('fake_note')).toBe(true)
    expect(service.hasTool('note')).toBe(false)
  })
})

describe('permission requests for agyhost tools', () => {
  const ask = (sessionId: string, name: string): Promise<PermissionOutcome> =>
    permHandler({
      sessionId,
      toolCall: { toolCallId: 't', name },
      options: [
        { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
        { optionId: 'deny', name: 'Deny', kind: 'reject_once' }
      ]
    })
  const allowed = { outcome: { outcome: 'selected', optionId: 'allow' } }

  test('a tool a running plugin registered is allowed without asking', async () => {
    await setup()
    const { sessionId } = await manager.newSession('C:/p', { 'fake.note': true })
    await expect(ask(sessionId, 'mcp_agyhost_fake_note')).resolves.toEqual(allowed)
  })

  test('an agyhost-prefixed tool no plugin registered is asked about', async () => {
    await setup()
    const { sessionId } = await manager.newSession('C:/p', { 'fake.note': true })
    let settled = false
    void ask(sessionId, 'mcp_agyhost_stranger_x').then(() => (settled = true))
    await new Promise((r) => setTimeout(r, 20))
    expect(settled).toBe(false) // waiting on the user, not auto-allowed
  })
})

describe('permission boundary', () => {
  const options: RequestPermissionParams['options'] = [
    { kind: 'allow_once', name: 'Allow', optionId: 'a' },
    { kind: 'reject_once', name: 'Reject', optionId: 'r' }
  ]
  const start = async () => {
    await setup()
    const { sessionId } = await manager.newSession('C:/p', { 'fake.note': false })
    const events: any[] = []
    manager.on('event', (e) => events.push(e.type === 'host' ? e.event : e))
    const send = (name: string, args: Record<string, unknown>, choices = options) =>
      permHandler({ sessionId, toolCall: { toolCallId: 't', name, args }, options: choices })
    return { events, send, sessionId }
  }
  test('a nonexistent allow option cannot grant a future permission or display success', async () => {
    const { events, send, sessionId } = await start()
    const answer = send('write_file', { Path: 'notes.md' }, [options[1]])
    manager.resolvePermission(sessionId, events[0].requestKey, 'allow', true)
    expect(await answer).toEqual({ outcome: { outcome: 'cancelled' } })
    expect(events.at(-1).resolution).toBe('cancelled')
    await manager.reloadSession(sessionId)
    void send('write_file', { Path: 'notes.md' })
    expect(events.at(-1).kind).toBe('permission')
  })
  test('full access records a masked automatic approval and still requires a valid allow option', async () => {
    const { events, send, sessionId } = await start()
    acp.setConfigOption = async () => []
    await manager.setConfig(sessionId, 'mode', 'full-access')
    await expect(send('mcp_demo_read', { password: 'DUMMY' })).resolves.toEqual({
      outcome: { outcome: 'selected', optionId: 'a' }
    })
    expect(events.at(-1).resolution).toBe('auto')
    const notification = (event: (typeof events)[number]) =>
      shouldNotify({ type: 'host', sessionId, event }, DEFAULT_SETTINGS, {
        focused: false,
        lang: 'zh'
      })
    expect(events.at(-2).kind).toBe('permission')
    expect(events.map(notification).filter(Boolean)).toEqual([])
    expect(JSON.stringify(events)).not.toContain('DUMMY')
    void send('mcp_demo_read', { password: 'DUMMY' }, [options[1]])
    expect(events.at(-1).kind).toBe('permission')
    expect(notification(events.at(-1))?.title).toBe('需要你的审批')
  })
  test('an enabled desktop plugin still receives its full tool payload', async () => {
    await setup()
    const { sessionId } = await manager.newSession('C:/p', { 'fake.note': true })
    const send = vi.fn()
    manager.on('event', send)
    const rawInput = { prompt: 'x'.repeat(6000), url: 'https://a.invalid/?page=2' }
    acp.emit('update', sessionId, {
      sessionUpdate: 'tool_call',
      name: 'mcp_agyhost_fake_note',
      toolCallId: 't',
      rawInput
    })
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ update: expect.objectContaining({ rawInput }) })
    )
  })
  test('a registered but disabled plugin tool is not implicitly trusted', async () => {
    const { events, send } = await start()
    void send('mcp_agyhost_fake_note', {})
    expect(events.at(-1).kind).toBe('permission')
  })
  test('external approvals cannot be remembered by a forged renderer choice, including after reload', async () => {
    const { events, send, sessionId } = await start()
    const answer = send('mcp_browser_go', { url: 'https://a.invalid' })
    expect(events[0].params.canRemember).toBe(false)
    manager.resolvePermission(sessionId, events[0].requestKey, 'allow', true)
    expect(await answer).toEqual({ outcome: { outcome: 'selected', optionId: 'a' } })
    await manager.reloadSession(sessionId)
    void send('mcp_browser_go', { url: 'https://b.invalid' })
    expect(events.at(-1).kind).toBe('permission')
  })
  test('permission and timeline IPC omit nested secrets and retain ordinary arguments', async () => {
    const { events, sessionId } = await start()
    const toolCall = {
      toolCallId: 'id',
      name: 'mcp_api_read',
      args: {
        url: 'https://me:DUMMY@example.org/path?token=DUMMY',
        headers: { Authorization: 'Bearer DUMMY' },
        list: [{ api_key: 'DUMMY' }],
        method: 'GET',
        toolSummary: 'Read'
      },
      rawInput: { password: 'DUMMY', limit: 2 }
    }
    void permHandler({ sessionId, toolCall, options })
    acp.emit('update', sessionId, { sessionUpdate: 'tool_call', ...toolCall })
    acp.emit('update', sessionId, {
      sessionUpdate: 'tool_call_update',
      toolCallId: 'id',
      rawInput: { secret: 'DUMMY' }
    })
    expect(JSON.stringify(events)).not.toContain('DUMMY')
    expect(events[0].params.toolCall.args).toMatchObject({ method: 'GET', limit: 2 })
    expect(events[0].params.toolCall.args.toolSummary).toBeUndefined()
    expect(events[1].update.rawInput).toMatchObject({ method: 'GET', limit: 2 })
    expect(toolCall.rawInput.password).toBe('DUMMY')
  })
})
