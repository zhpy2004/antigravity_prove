import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { McpStore, validateDraft } from '../../src/main/mcp-store'
import { windowsUserEnv } from '../../src/main/mcp-env'
import { SessionManager } from '../../src/main/session-manager'
import { PromptQueue } from '../../src/main/queue'
import { applyHostEvent, emptyView } from '../../src/shared/transcript'
import type { McpServerSpec, SessionInit } from '../../src/shared/types'

const draft = {
  id: 'docs',
  command: 'C:\\Program Files\\node.exe',
  args: ['C:\\tools\\server file.js', '--stdio'],
  env: ['DOCS_KEY'],
  defaultOn: false
}
let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'managed-mcp-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function fixture() {
  const opts = {
    path: join(dir, 'mcp-servers.json'),
    storage: {
      isEncryptionAvailable: () => true,
      encryptString: (s: string) => Buffer.from(s).reverse(),
      decryptString: (b: Buffer) => b.reverse().toString()
    },
    globalNames: vi.fn(async (): Promise<string[]> => []),
    confirm: vi.fn(async () => true),
    executable: vi.fn(() => true),
    env: { DOCS_KEY: 'dummy-value', OTHER: 'not-requested' }
  }
  const store = new McpStore(opts)
  const add = async (defaultOn = false): Promise<void> => {
    await store.change({ kind: 'save', draft: { ...draft, defaultOn }, editing: false })
    await store.change({ kind: 'enable', id: 'docs', on: true })
  }
  return { opts, store, add }
}
test.each([
  { id: 'agyhost' },
  { id: 'agy-host_tools' },
  { id: 'Agyhost' },
  { id: '../foo' },
  { command: 'npx' },
  { command: 'C:/cmd.exe' },
  { command: 'C:/bad.exe & dir' },
  { env: ['SECRET=plain'] },
  { env: ['AGY_HOST_TOKEN'] },
  { env: ['Node_Options'] },
  { env: ['X', 'x'] },
  { args: ['a\nb'] },
  { args: ['\u202edanger'] }
])('reject unsafe input %j', (patch) => {
  expect(() => validateDraft({ ...draft, ...patch })).toThrow(/MCP_/)
})

test('save never launches or approves, cancellation and global collisions keep it off', async () => {
  const { store, opts } = fixture()
  await store.change({ kind: 'save', draft: { ...draft, defaultOn: true }, editing: false })
  expect(store.list()[0].enabled).toBe(false)
  expect(opts.confirm).not.toHaveBeenCalled()
  opts.confirm.mockResolvedValueOnce(false)
  const enable = { kind: 'enable' as const, id: 'docs', on: true }
  expect(await store.change(enable)).toBe(false)
  opts.globalNames.mockResolvedValueOnce(['DO-CS'])
  await expect(store.change(enable)).rejects.toThrow('MCP_CONFLICT')
  expect(store.selected(null)).toEqual([])
  await expect(
    store.change({ kind: 'save', draft: { ...draft, id: 'do_cs' }, editing: false })
  ).rejects.toThrow('MCP_CONFLICT')
  expect(opts.confirm).toHaveBeenCalledTimes(1)
})

test('encrypted approval and selections survive restart, editing revokes both, corrupt file stays untouched', async () => {
  const { store, opts, add } = fixture()
  await add(true)
  store.remember('s', ['docs'])
  const raw = readFileSync(opts.path, 'utf8')
  expect(raw).not.toMatch(/docs|node\.exe|dummy-value/)
  expect(opts.storage.decryptString(Buffer.from(JSON.parse(raw).payload, 'base64'))).not.toContain(
    'dummy-value'
  )
  const loaded = new McpStore(opts)
  expect(loaded.selected('s')).toEqual(['docs'])
  expect(loaded.selected('old')).toEqual([])
  expect(loaded.selected(null)).toEqual(['docs'])
  await loaded.change({ kind: 'save', editing: true, draft })
  expect(loaded.list()[0].enabled).toBe(false)
  await loaded.change({ kind: 'enable', id: 'docs', on: true })
  expect(loaded.selected('s')).toEqual([])
  await loaded.change({ kind: 'remove', id: 'docs' })
  expect(new McpStore(opts).list()).toEqual([])
  writeFileSync(opts.path, 'broken')
  const broken = new McpStore(opts)
  expect(broken.selected(null)).toEqual([])
  await expect(broken.change({ kind: 'save', draft, editing: false })).rejects.toThrow(
    'MCP_STORAGE'
  )
  expect(readFileSync(opts.path, 'utf8')).toBe('broken')
})
test('no plaintext fallback, only named env travels to ACP and an inflight grant cannot change', async () => {
  const { store, opts, add } = fixture()
  opts.storage.isEncryptionAvailable = () => false
  await expect(add()).rejects.toThrow('MCP_STORAGE')
  expect(store.list()).toEqual([])
  opts.storage.isEncryptionAvailable = () => true
  await add()
  const run = vi.fn(async (specs: McpServerSpec[]) => {
    expect(specs[0]).toEqual({
      name: 'docs',
      command: draft.command,
      args: draft.args,
      env: [{ name: 'DOCS_KEY', value: 'dummy-value' }]
    })
    await expect(store.change({ kind: 'remove', id: 'docs' })).rejects.toThrow('MCP_BUSY')
    throw new Error('dummy-value')
  })
  await expect(store.mount(['docs'], run)).rejects.toThrow('MCP_MOUNT')
  opts.globalNames.mockResolvedValueOnce(['docs'])
  await expect(store.mount(['docs'], run)).rejects.toThrow('MCP_CONFLICT')
  opts.env.DOCS_KEY = ''
  await expect(store.mount(['docs'], run)).rejects.toThrow('MCP_MISSING_ENV')
  expect(run).toHaveBeenCalledTimes(1)
})

test('missing process variables are resolved per mount, never persisted or cached', async () => {
  const { opts, add } = fixture()
  await add()
  const fallbackEnv = vi.fn(async () => ({ DOCS_KEY: 'from-user' }))
  const store = new McpStore({ ...opts, fallbackEnv })
  const read = () => store.mount(['docs'], async ([server]) => server.env)
  expect(await read()).toEqual([{ name: 'DOCS_KEY', value: 'dummy-value' }])
  expect(fallbackEnv).not.toHaveBeenCalled()
  Reflect.deleteProperty(opts.env, 'DOCS_KEY')
  expect(await read()).toEqual([{ name: 'DOCS_KEY', value: 'from-user' }])
  expect(fallbackEnv).toHaveBeenCalledWith(['DOCS_KEY'])
  expect(opts.env).not.toHaveProperty('DOCS_KEY')
  fallbackEnv.mockRejectedValueOnce(Error('private detail'))
  await expect(read()).rejects.toThrow('MCP_MISSING_ENV')
  expect(JSON.stringify(store.list())).not.toContain('from-user')
})

test.runIf(process.platform === 'win32')(
  'Windows lookup only returns the declared user variable when the launcher lacks it',
  async () => {
    const { opts, add } = fixture()
    await add()
    const store = new McpStore({ ...opts, env: {}, fallbackEnv: windowsUserEnv })
    await store.change({ kind: 'save', draft: { ...draft, env: ['TEMP'] }, editing: true })
    await store.change({ kind: 'enable', id: 'docs', on: true })
    const result = await store.mount(['docs'], async ([server]) => server.env)
    expect(result.map((x) => x.name)).toEqual(['TEMP'])
    expect(Boolean(result[0].value)).toBe(true)
  }
)

async function session(defaultOn = false) {
  const { store, add, opts } = fixture()
  await add(defaultOn)
  const calls: string[][] = []
  const order: string[] = []
  const init = (sessionId: string, specs: McpServerSpec[]): SessionInit => {
    calls.push(specs.map((s) => s.name))
    order.push('load')
    return { sessionId, configOptions: [] }
  }
  let end!: () => void
  let fail!: () => void
  const acp = Object.assign(new EventEmitter(), {
    onPermissionRequest: vi.fn(),
    canLoadSession: true,
    cancel: vi.fn(),
    setConfigOption: vi.fn(async () => []),
    newSession: async (_cwd: string, specs: McpServerSpec[]) => init('new', specs),
    loadSession: vi.fn(async (id: string, _cwd: string, specs: McpServerSpec[]) => init(id, specs)),
    prompt: vi.fn(
      (_id: string, text: string) =>
        new Promise((resolve, reject) => {
          order.push(text)
          end = () => resolve({ stopReason: 'end_turn' })
          fail = () => reject(new Error('prompt failed'))
        })
    )
  })
  let seq = 0
  const bridge = {
    url: 'http://127.0.0.1:1',
    registerSession: () => ({ hostKey: 'k' + ++seq, token: 't' }),
    unregisterSession: vi.fn()
  }
  const mgr = new SessionManager({
    acp: acp as never,
    bridge: bridge as never,
    queue: new PromptQueue(join(dir, 'q.json')),
    mcp: store,
    nodeExecPath: 'node',
    mcpScriptPath: 'host.mjs'
  })
  await mgr.newSession('C:/repo')
  return { mgr, acp, calls, order, store, opts, end: () => end(), fail: () => fail() }
}

test('new defaults never attach to older sessions; idle reload, restore and global revoke target only selected sessions', async () => {
  const { mgr, calls, store } = await session(true)
  await mgr.loadSession('old', 'C:/repo')
  expect(calls).toEqual([['agyhost', 'docs'], ['agyhost']])
  expect(await mgr.setSessionMcp('old', 'docs', true)).toBe('reloaded')
  await mgr.loadSession('old', 'C:/repo')
  expect(calls.at(-1)).toEqual(['agyhost', 'docs'])
  await mgr.setSessionMcp('new', 'docs', false)
  await store.change({ kind: 'enable', id: 'docs', on: false })
  await mgr.detachMcp('docs')
  expect(calls.slice(4)).toEqual([['agyhost'], ['agyhost']])
  expect(mgr.sessionMcp('old')).toEqual([])
  await expect(mgr.setSessionMcp('new', 'docs', true)).rejects.toThrow('MCP_ID')
})
test('busy switches coalesce before the queue advances, including on prompt failure', async () => {
  const { mgr, order, end, fail } = await session()
  mgr.send('new', 'first')
  mgr.send('new', 'second')
  for (const on of [true, false, true])
    expect(await mgr.setSessionMcp('new', 'docs', on)).toBe('deferred')
  expect(mgr.sessionMcp('new')[0]).toMatchObject({ on: true, state: 'pending' })
  end()
  await vi.waitFor(() => expect(order).toEqual(['load', 'first', 'load', 'second']))
  expect(mgr.sessionMcp('new')[0].state).toBe('submitted')
  await mgr.setSessionMcp('new', 'docs', false)
  fail()
  await vi.waitFor(() => expect(mgr.sessionMcp('new')[0].state).toBe('off'))
})
test('failed ACP reload rolls back the selection, transcript and queued messages', async () => {
  const { mgr, acp, store, end } = await session()
  acp.loadSession.mockRejectedValueOnce(new Error('dummy-value'))
  mgr.send('new', 'first')
  mgr.send('new', 'queued')
  await mgr.setSessionMcp('new', 'docs', true)
  end()
  await vi.waitFor(() =>
    expect(mgr.sessionMcp('new')[0]).toMatchObject({ on: false, state: 'failed' })
  )
  expect(store.selected('new')).toEqual([])
  expect(mgr.queueList('new')[0].text).toBe('queued')
  await mgr.setSessionMcp('new', 'docs', true)
  expect(acp.prompt).toHaveBeenCalledTimes(1)
  const initial = applyHostEvent(emptyView('s'), { kind: 'notice', text: 'before' })
  const loading = applyHostEvent(initial, { kind: 'reload', phase: 'start' })
  const restored = applyHostEvent(loading, {
    kind: 'reload',
    phase: 'failed',
    message: 'MCP_MOUNT'
  })
  expect(restored.items[0]).toEqual(initial.items[0])
  expect(restored.beforeReload).toBeUndefined()
})

const request = {
  sessionId: 'new',
  toolCall: { toolCallId: 'late', name: 'mcp_docs_read', title: 'read' },
  options: [{ kind: 'allow_once', name: 'yes', optionId: 'yes' }]
}

test.each(['auto', 'full-access'])(
  'cancel takes precedence over %s and resets next turn',
  async (mode) => {
    const { mgr, acp, end } = await session(true)
    const ask = acp.onPermissionRequest.mock.calls[0][0]
    await mgr.setConfig('new', 'mode', mode)
    mgr.send('new', 'first')
    mgr.cancel('new')
    const events = vi.fn()
    mgr.on('event', events)
    const late = ask(request)
    expect(events).not.toHaveBeenCalled()
    expect(await late).toEqual({ outcome: { outcome: 'cancelled' } })
    end()
    await vi.waitFor(() => expect(mgr.isRunning('new')).toBe(false))
    await mgr.setConfig('new', 'mode', 'full-access')
    mgr.send('new', 'next')
    expect(
      await ask({ ...request, toolCall: { ...request.toolCall, toolCallId: 'next' } })
    ).toMatchObject({ outcome: { optionId: 'yes' } })
  }
)

test('a failed global removal holds the queue and only blocks the affected session until retry', async () => {
  const { mgr, acp, store, end } = await session(true)
  await mgr.loadSession('other', 'C:/repo')
  mgr.send('new', 'first')
  mgr.send('new', 'held')
  acp.loadSession.mockRejectedValueOnce(new Error('secret'))
  await store.change({ kind: 'remove', id: 'docs' })
  expect(await mgr.detachMcp('docs')).toBe('deferred')
  end()
  await vi.waitFor(() => expect(mgr.sessionMcp('new')[0]?.state).toBe('blocked'))
  expect(() => mgr.send('new', 'unsafe')).toThrow('MCP_REVOKED')
  mgr.sendNow('new', mgr.queueList('new')[0].id)
  expect(mgr.queueList('new')[0].text).toBe('held')
  expect(acp.prompt).toHaveBeenCalledTimes(1)
  expect(mgr.send('other', 'safe')).toBe('sent')
  await mgr.setSessionMcp('new', 'docs', false)
  expect(acp.prompt).toHaveBeenCalledTimes(2)
  expect(mgr.send('new', 'safe')).toBe('sent')
})
test('busy off survives restart even if encryption is unavailable and a later reload fails', async () => {
  const { mgr, acp, opts, store, end } = await session(true)
  store.remember('other', ['docs'])
  opts.storage.isEncryptionAvailable = () => false
  mgr.send('new', 'busy')
  acp.loadSession.mockRejectedValueOnce(new Error('secret'))
  await mgr.setSessionMcp('new', 'docs', false)
  expect(new McpStore(opts).selected('new')).toEqual([])
  expect(new McpStore(opts).selected('other')).toEqual(['docs'])
  expect(readFileSync(opts.path, 'utf8')).not.toMatch(/docs|new|dummy-value/)
  end()
  await vi.waitFor(() => expect(mgr.sessionMcp('new')[0].state).toBe('blocked'))
  opts.storage.isEncryptionAvailable = () => true
  await mgr.setSessionMcp('new', 'docs', false)
  await mgr.setSessionMcp('new', 'docs', true)
  expect(new McpStore(opts).selected('new')).toEqual(['docs'])
})
test('preflight skips a broken default, keeps healthy peers and retries saved preferences on restore', async () => {
  const { mgr, opts, store, calls } = await session(true)
  await store.change({
    kind: 'save',
    draft: { ...draft, id: 'healthy', env: [], defaultOn: true },
    editing: false
  })
  await store.change({ kind: 'enable', id: 'healthy', on: true })
  opts.env.DOCS_KEY = ''
  const events = vi.fn()
  mgr.on('event', events)
  await mgr.newSession('C:/other')
  expect(calls.at(-1)).toEqual(['agyhost', 'healthy'])
  expect(opts.globalNames).toHaveBeenLastCalledWith('C:/other')
  expect(mgr.sessionMcp('new')[0]).toMatchObject({
    on: false,
    state: 'failed',
    issue: 'MCP_MISSING_ENV'
  })
  expect(JSON.stringify(events.mock.calls)).toContain('MCP_MISSING_ENV')
  await expect(mgr.setSessionMcp('new', 'docs', true)).rejects.toThrow('MCP_MISSING_ENV')
  expect(mgr.send('new', 'still works')).toBe('sent')
  store.remember('old', ['docs', 'healthy'])
  opts.env.DOCS_KEY = 'present'
  opts.globalNames.mockResolvedValueOnce(['DO-CS'])
  await mgr.loadSession('old', 'C:/repo')
  expect(calls.at(-1)).toEqual(['agyhost', 'healthy'])
  expect(mgr.sessionMcp('old')[0].issue).toBe('MCP_CONFLICT')
  await mgr.loadSession('old', 'C:/repo')
  expect(calls.at(-1)).toEqual(['agyhost', 'docs', 'healthy'])
})
test('no load capability disables switching before any reload or write', async () => {
  const { mgr, acp, store } = await session()
  acp.canLoadSession = false
  expect(mgr.sessionMcp('new')[0]).toMatchObject({ issue: 'MCP_NO_LOAD', disabled: true })
  await expect(mgr.setSessionMcp('new', 'docs', true)).rejects.toThrow('MCP_NO_LOAD')
  await expect(mgr.loadSession('new', 'C:/repo')).rejects.toThrow('MCP_NO_LOAD')
  expect(acp.loadSession).not.toHaveBeenCalled()
  expect(store.selected('new')).toEqual([])
})

test('a completely unwritable snapshot rejects off and holds the live session until successful retry', async () => {
  const { mgr, opts, acp } = await session(true)
  const locked = opts.path + '.tmp'
  mkdirSync(locked)
  await expect(mgr.setSessionMcp('new', 'docs', false)).rejects.toThrow('MCP_STORAGE')
  expect(acp.loadSession).not.toHaveBeenCalled()
  expect(() => mgr.send('new', 'unsafe')).toThrow('MCP_REVOKED')
  expect(mgr.sessionMcp('new')[0].state).toBe('blocked')
  await expect(mgr.reloadSession('new')).rejects.toThrow('MCP_REVOKED')
  rmSync(locked, { recursive: true })
  await mgr.setSessionMcp('new', 'docs', false)
  expect(new McpStore(opts).selected('new')).toEqual([])
  expect(mgr.send('new', 'safe')).toBe('sent')
})
test('revoking during a turn cancels existing approvals and declines late calls before full access', async () => {
  const { mgr, acp, store } = await session(true)
  const ask = acp.onPermissionRequest.mock.calls[0][0]
  mgr.send('new', 'busy')
  const pending = ask(request)
  await store.change({ kind: 'enable', id: 'docs', on: false })
  await mgr.detachMcp('docs')
  expect(await pending).toEqual({ outcome: { outcome: 'cancelled' } })
  await mgr.setConfig('new', 'mode', 'full-access')
  expect(await ask(request)).toEqual({ outcome: { outcome: 'cancelled' } })
})
test('repeated denials survive a cold start and are folded into the next encrypted snapshot', async () => {
  const { opts, store, add } = fixture()
  await add()
  for (const id of ['one', 'two', 'three']) store.remember(id, ['docs'])
  opts.storage.isEncryptionAvailable = () => false
  store.revoke('one', 'docs')
  new McpStore(opts).revoke('two', 'docs')
  const fresh = new McpStore(opts)
  expect(fresh.selected('one')).toEqual([])
  expect(fresh.selected('two')).toEqual([])
  expect(fresh.selected('three')).toEqual(['docs'])
  opts.storage.isEncryptionAvailable = () => true
  fresh.remember('four', ['docs'])
  expect(JSON.parse(readFileSync(opts.path, 'utf8')).version).toBe(1)
  expect(new McpStore(opts).selected('one')).toEqual([])
  expect(new McpStore(opts).selected('two')).toEqual([])
})
test.each(['MCP_EXE', 'MCP_LIST'])(
  'restore skips unsafe mounts on %s and never replays a rejected ACP load',
  async (code) => {
    const { mgr, acp, opts, calls } = await session(true)
    if (code === 'MCP_EXE') opts.executable.mockReturnValueOnce(false)
    else opts.globalNames.mockRejectedValueOnce(new Error('secret'))
    await mgr.loadSession('new', 'C:/repo')
    expect(calls.at(-1)).toEqual(['agyhost'])
    expect(mgr.sessionMcp('new')[0]).toMatchObject({ on: false, state: 'failed', issue: code })
    acp.loadSession.mockRejectedValueOnce(new Error('secret'))
    await expect(mgr.loadSession('new', 'C:/repo')).rejects.toThrow('MCP_MOUNT')
    expect(acp.loadSession).toHaveBeenCalledTimes(2)
  }
)

test('cancel also rejects late host cards across a reload until a new turn begins', async () => {
  const { mgr, end } = await session()
  mgr.send('new', 'first')
  mgr.cancel('new')
  await expect(mgr.handleBridgeCall('k1', 'ask_choices', {})).resolves.toEqual({ cancelled: true })
  end()
  await vi.waitFor(() => expect(mgr.isRunning('new')).toBe(false))
  await mgr.reloadSession('new')
  await expect(mgr.handleBridgeCall('k2', 'update_plan', {})).resolves.toEqual({ cancelled: true })
  mgr.send('new', 'next')
  await expect(mgr.handleBridgeCall('k2', 'update_plan', {})).resolves.toEqual({ ok: true })
})

test('close stale worker only after successful preflight, and keep closed session on hold until retry', async () => {
  const { mgr, acp, opts, calls } = await session()
  const close = vi.fn(async () => {})
  Object.assign(acp, { canCloseSession: true, closeSession: close })
  opts.env.DOCS_KEY = ''
  await expect(mgr.setSessionMcp('new', 'docs', true)).rejects.toThrow('MCP_MISSING_ENV')
  expect(close).not.toHaveBeenCalled()
  opts.env.DOCS_KEY = 'fake'
  acp.loadSession.mockRejectedValueOnce(new Error('failed'))
  await expect(mgr.setSessionMcp('new', 'docs', true)).rejects.toThrow('MCP_CLOSED')
  expect(close).toHaveBeenCalledTimes(1)
  expect(() => mgr.send('new', 'hold')).toThrow('MCP_CLOSED')
  await mgr.refreshExtensions('new')
  expect(close).toHaveBeenCalledTimes(1)
  expect(calls.at(-1)).toEqual(['agyhost'])
  await mgr.setSessionMcp('new', 'docs', true)
  expect(close).toHaveBeenCalledTimes(2)
  expect(calls.at(-1)).toEqual(['agyhost', 'docs'])
  await mgr.setSessionMcp('new', 'docs', false)
  expect(close).toHaveBeenCalledTimes(3)
  expect(calls.at(-1)).toEqual(['agyhost'])
})
