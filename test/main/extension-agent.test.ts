import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Extensions, BUILTIN_SKILL_TOOL } from '../../src/main/extensions'
import { EXTENSION_TOOL, manageExtension, findRuntimes } from '../../src/main/extension-agent'
import { withGithubSkill } from '../../src/main/skill-download'
import { McpRuntime } from '../../src/main/mcp-runtime'
import { McpStore } from '../../src/main/mcp-store'
import { DEV_TOOLS } from '../../src/main/dev-workspace'
import { WORK_TOOLS } from '../../src/main/work-service'
import { buildAgyhostServer } from '../../src/main/bridge/system-prompt'
import { EventEmitter } from 'node:events'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { HostBridgeServer } from '../../src/main/bridge/bridge-server'
import { SessionManager } from '../../src/main/session-manager'
import { PromptQueue } from '../../src/main/queue'
import type { McpServerSpec } from '../../src/shared/types'

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'extension-agent-'))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))
const text = '---\nname: report\ndescription: Read a report\n---\nInstructions'
function setup() {
  const cwd = join(root, 'project')
  mkdirSync(cwd)
  const confirm = vi.fn<(op: string, target: string) => Promise<boolean>>().mockResolvedValue(true)
  const run = vi.fn(async (args: string[]) =>
    args[1] === 'list' ? '[{"name":"demo"}]' : '{"valid":true}'
  )
  const extensions = new Extensions({
    home: root,
    cwd,
    agy: 'mock',
    project: (s) => (s === 's' ? cwd : null),
    confirm,
    run,
    trash: vi.fn(),
    pick: vi.fn()
  })
  const storage = {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(s).reverse(),
    decryptString: (s: Buffer) => s.reverse().toString()
  }
  const store = new McpStore({
    storage,
    path: join(root, 'm.json'),
    env: { SAMPLE_LOG: join(root, 'events') },
    executable: () => true,
    globalNames: async () => [],
    confirm: (s) => confirm('launch', s.command)
  })
  const runtime = new McpRuntime(
    store,
    { dir: join(root, 'tokens'), storage, open: vi.fn() },
    cwd,
    confirm
  )
  const sessions = {
    cwdOf: () => cwd,
    sessionMcp: () => [],
    setSessionMcp: vi.fn(async () => 'deferred' as const),
    refreshExtensions: vi.fn(async () => 'deferred' as const)
  }
  const plugins = vi.fn(async () => [
    { name: 'demo', enabled: true, version: '1', source: 'private' }
  ])
  const deps: Parameters<typeof manageExtension>[0] = {
    extensions,
    store,
    runtime,
    sessions,
    confirm,
    plugins,
    nativeNames: async () => ['native'],
    changed: vi.fn(),
    change: async (a, agent) => ((await store.change(a, agent)) === false ? 'cancelled' : 'saved')
  }
  const invoke = (action: string, fields: Record<string, unknown> = {}, valid = () => true) =>
    manageExtension(deps, 's', { action, ...fields }, valid)
  return { invoke, cwd, confirm, store, sessions, run, extensions, plugins, deps }
}
test('desktop tools fit in agyhost environment with the extension tool', () => {
  const tools = [...DEV_TOOLS, ...WORK_TOOLS, BUILTIN_SKILL_TOOL, EXTENSION_TOOL]
  const spec = buildAgyhostServer({
    nodeExecPath: 'node',
    scriptPath: 'mcp',
    bridgeUrl: 'local',
    hostKey: 'key',
    token: 't',
    extraTools: tools
  })
  expect(spec.env.find((x) => x.name === 'AGY_HOST_EXTRA_TOOLS')?.value).toContain(
    'extension_manage'
  )
})
test('real stdio registration checks inventory before scheduling a mount, never calls tools', async () => {
  const { invoke, store, sessions } = setup()
  const result = await invoke('mcp_add', {
    id: 'sample',
    command: process.execPath,
    args: [resolve('test/fixtures/extension-server.mjs')],
    env: ['SAMPLE_LOG']
  })
  expect(result).toMatchObject({
    ok: true,
    connected: true,
    tools: ['get_ticket', 'hidden_probe'],
    reload: 'deferred'
  })
  expect(sessions.setSessionMcp).toHaveBeenCalledWith('s', 'sample', true)
  expect(store.list()[0]).toMatchObject({ enabled: true, defaultOn: false })
  expect(readFileSync(join(root, 'events'), 'utf8')).not.toContain('tools/call')
  expect(JSON.stringify(await invoke('inventory'))).not.toContain('extension-server')
  expect(await invoke('mcp_disable', { id: 'sample' })).toMatchObject({ ok: true })
  expect(store.list()[0].enabled).toBe(false)
  await invoke('mcp_remove', { id: 'sample' })
  expect(store.list()).toEqual([])
})
test('cancelled or stale approvals cannot change existing configuration or schedule mounts', async () => {
  const { invoke, store, confirm, sessions } = setup()
  const fields = { id: 'sample', command: process.execPath, env: ['MISSING'] }
  expect(await invoke('mcp_add', fields)).toMatchObject({
    error: 'MCP_MISSING_ENV',
    committed: false
  })
  expect(store.list()).toEqual([])
  await store.change({
    kind: 'save',
    editing: false,
    draft: { ...fields, env: [], defaultOn: false, args: [] }
  })
  const before = store.list()
  expect(await invoke('mcp_replace', { ...fields, env: [], args: ['--version'] })).toMatchObject({
    error: 'MCP_CONNECT',
    committed: false
  })
  expect(store.list()).toEqual(before)
  confirm.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
  expect(await invoke('mcp_replace', { ...fields, args: ['changed'] })).toMatchObject({
    cancelled: true
  })
  let live = true
  confirm.mockImplementationOnce(async () => {
    live = false
    return true
  })
  expect(await invoke('mcp_remove', { id: 'sample' }, () => live)).toMatchObject({
    cancelled: true
  })
  expect(store.list()).toEqual(before)
  expect(sessions.setSessionMcp).not.toHaveBeenCalled()
})
test('rejects arbitrary scope, inline credentials and paths outside the active project', async () => {
  const { invoke, confirm } = setup()
  expect(await invoke('skill_create', { sessionId: 'another', text })).toMatchObject({
    error: 'EXT_INPUT'
  })
  expect(await invoke('skill_import', { target: '../other' })).toMatchObject({
    error: 'EXT_SOURCE'
  })
  expect(
    await invoke('mcp_add', { id: 'secret', command: 'node', args: ['--token', 'private'] })
  ).toMatchObject({ error: 'MCP_ENV' })
  expect(
    await invoke('mcp_add', { id: 'secret', command: 'node', env: { TOKEN: 'private' } })
  ).toMatchObject({ error: 'EXT_INPUT' })
  expect(confirm).not.toHaveBeenCalled()
})
test('skill creation, read, edit, scope and deferred refresh', async () => {
  const { invoke, cwd, extensions } = setup()
  expect(await invoke('skill_create', { text })).toMatchObject({ ok: true, reload: 'deferred' })
  const file = join(cwd, '.agents', 'skills', 'report', 'SKILL.md')
  expect(readFileSync(file, 'utf8')).toBe(text)
  const [row] = (await extensions.execute({ kind: 'catalog', sessionId: 's' })).skills!
  const key = row.key
  const read = (await invoke('skill_read', { key })) as { revision: string }
  expect(
    await invoke('skill_edit', { key, revision: read.revision, text: text + ' changed' })
  ).toMatchObject({ ok: true })
  expect(await invoke('skill_edit', { key, revision: read.revision, text })).toMatchObject({
    error: 'EXT_STALE'
  })
  expect(await invoke('skill_disable', { key })).toMatchObject({ ok: true })
  expect(existsSync(file)).toBe(false)
})
test('imports project skill folder with supporting files without a directory picker', async () => {
  const { invoke, cwd } = setup()
  const dir = join(cwd, 'report')
  mkdirSync(dir)
  writeFileSync(join(dir, 'SKILL.md'), text)
  writeFileSync(join(dir, 'guide.md'), 'support')
  expect(await invoke('skill_import', { target: 'report' })).toMatchObject({ ok: true })
  expect(readFileSync(join(cwd, '.agents/skills/report/guide.md'), 'utf8')).toBe('support')
})
test('GitHub imports pin the commit, clean staging, and reject traversal', async () => {
  const sha = 'a'.repeat(40),
    url = 'https://github.com/example/demo/tree/main/skills/report'
  const request = vi.fn(async (address: Parameters<typeof fetch>[0]) => {
    if (String(address).includes('/commits/')) return Response.json({ sha })
    if (String(address).includes('/git/trees/'))
      return Response.json({
        tree: [{ path: 'skills/report/SKILL.md', type: 'blob', mode: '100644' }]
      })
    expect(String(address)).toContain(sha)
    return new Response(text)
  })
  const dir = await withGithubSkill(
    url,
    () => true,
    async (p) => {
      expect(readFileSync(join(p, 'SKILL.md'), 'utf8')).toBe(text)
      return p
    },
    request
  )
  expect(existsSync(dir)).toBe(false)
  await expect(withGithubSkill(url + '/../bad', () => true, vi.fn(), request)).rejects.toThrow(
    'EXT_SOURCE'
  )
})
test('plugin update validates source before installing, never uninstalls, omits private fields', async () => {
  const { invoke, run } = setup()
  const result = await invoke('plugin_update', {
    id: 'demo',
    target: 'https://example.org/demo.zip'
  })
  expect(run.mock.calls.map(([a]) => a[1])).toEqual(['validate', 'install'])
  expect(JSON.stringify(result)).not.toContain('private')
  expect(result).toMatchObject({ previous: { version: '1' }, current: { version: '1' } })
})
test('discovers npx via Node, ignoring relative PATH entries', () => {
  const r = findRuntimes({ PATH: 'bad;C:\\node' }, (p) => /node.exe|npx-cli.js/.test(p))
  expect(r.node).toBe('C:\\node\\node.exe')
  expect(r.npx).toContain('node_modules\\npm\\bin\\npx-cli.js')
})
test('real agyhost and bridge defer a combined skill and MCP reload until turn end', async () => {
  const { deps, store, cwd } = setup()

  const bridge = new HostBridgeServer((key, tool, args) =>
    manager.handleBridgeCall(key, tool, args)
  )
  const client = new Client({ name: 'desktop-test', version: '1' })
  await bridge.start()
  let specs: McpServerSpec[] = []
  let finish!: () => void
  const acp = Object.assign(new EventEmitter(), {
    onPermissionRequest: vi.fn(),
    canLoadSession: true,
    canCloseSession: true,
    closeSession: vi.fn(async () => {}),
    newSession: async (_cwd: string, servers: McpServerSpec[], prompt: string) => {
      expect(prompt).toContain('extension_manage')
      specs = servers
      return { sessionId: 's', configOptions: [] }
    },
    loadSession: vi.fn(async (sessionId: string, _cwd: string, servers: McpServerSpec[]) => {
      specs = servers
      return { sessionId, configOptions: [] }
    }),
    prompt: () =>
      new Promise((r) => {
        finish = () => r({ stopReason: 'end_turn' })
      })
  })
  const manager: SessionManager = new SessionManager({
    acp: acp as never,
    bridge,
    queue: new PromptQueue(join(root, 'queue.json')),
    mcp: store,
    nodeExecPath: process.execPath,
    mcpScriptPath: resolve('resources/agyhost-mcp.mjs'),
    dev: {
      tools: [...DEV_TOOLS, ...WORK_TOOLS, BUILTIN_SKILL_TOOL, EXTENSION_TOOL],
      model: (id, _name, args, _full, valid) =>
        manageExtension({ ...deps, sessions: manager }, id, args, valid)
    }
  })
  try {
    await manager.newSession(cwd)
    const [spec] = specs
    await client.connect(
      new StdioClientTransport({
        command: spec.command,
        args: spec.args,
        env: Object.fromEntries(spec.env.map((v) => [v.name, v.value]))
      })
    )
    const tools = await client.listTools()
    expect(tools.tools.some((t) => t.name === 'extension_manage')).toBe(true)
    const call = async (args: Record<string, unknown>) =>
      client.callTool({ name: 'extension_manage', arguments: { ...args, toolSummary: 'ignored' } })
    expect(await call({ action: 'runtimes' })).toMatchObject({ isError: true })
    manager.send('s', 'simulated user request')
    const result = await call({ action: 'skill_create', text })
    expect(JSON.stringify(result)).toContain('deferred')
    expect(
      JSON.stringify(
        await call({
          action: 'mcp_add',
          id: 'sample',
          command: process.execPath,
          args: [resolve('test/fixtures/extension-server.mjs')],
          env: ['SAMPLE_LOG']
        })
      )
    ).toContain('get_ticket')
    expect(acp.closeSession).not.toHaveBeenCalled()
    finish()
    await vi.waitFor(() => expect(acp.loadSession).toHaveBeenCalledTimes(1))
    expect(acp.closeSession).toHaveBeenCalledTimes(1)
    expect(specs.map((s) => s.name)).toEqual(['agyhost', 'sample'])
    expect(store.selected('s')).toEqual(['sample'])
  } finally {
    await client.close()
    manager.dispose()
    await bridge.stop()
  }
})
test('npx.cmd resolves without a shell, disabled tools stay hidden, and cancellation keeps existing state', async () => {
  const { deps, store, invoke, confirm } = setup()
  deps.runtimes = () => ({ node: process.execPath, npx: 'C:\\tools\\npx-cli.js' })
  const probe = vi.spyOn(deps.runtime, 'probe').mockResolvedValue({
    tools: [{ name: 'hidden' }, { name: 'visible' }],
    resources: [],
    templates: [],
    prompts: [],
    checkedAt: 0
  })
  const result = await invoke('mcp_add', {
    id: 'example',
    command: 'npx.cmd',
    args: ['-y', 'example'],
    disabledTools: ['hidden']
  })
  expect(result).toMatchObject({ ok: true, tools: ['visible'] })
  expect(store.list()[0]).toMatchObject({
    command: process.execPath,
    args: ['C:\\tools\\npx-cli.js', '-y', 'example']
  })
  expect(probe).toHaveBeenCalledTimes(1)
  expect(confirm).toHaveBeenCalledTimes(1)
  confirm.mockResolvedValue(false)
  expect(await invoke('mcp_disable', { id: 'example' })).toMatchObject({ cancelled: true })
  expect(store.list()[0].enabled).toBe(true)
})
test('rejects GitHub symlinks and never follows arbitrary external destinations', async () => {
  const request = vi.fn(async (url: Parameters<typeof fetch>[0]) =>
    String(url).includes('/commits/')
      ? Response.json({ sha: 'a'.repeat(40) })
      : Response.json({ tree: [{ path: 'report/SKILL.md', type: 'blob', mode: '120000' }] })
  )
  const { invoke, deps, confirm } = setup()
  deps.request = request
  expect(
    await invoke('skill_import', { target: 'https://example.org/user/repo/tree/main/report' })
  ).toMatchObject({ error: 'EXT_SOURCE' })
  expect(confirm).not.toHaveBeenCalled()
  expect(
    await invoke('skill_import', {
      target: 'https://github.com/user/repo/blob/main/report/SKILL.md'
    })
  ).toMatchObject({ error: 'EXT_SOURCE' })
  expect(request).toHaveBeenCalledTimes(2)
  expect(deps.changed).not.toHaveBeenCalled()
})
test('does not write a skill after the initiating turn was interrupted during confirmation', async () => {
  const { invoke, confirm, cwd, deps } = setup()
  let live = true
  confirm.mockImplementationOnce(async () => {
    live = false
    return true
  })
  expect(await invoke('skill_create', { text }, () => live)).toMatchObject({ cancelled: true })
  expect(existsSync(join(cwd, '.agents/skills/report/SKILL.md'))).toBe(false)
  expect(deps.changed).not.toHaveBeenCalled()
})
