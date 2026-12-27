import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { AcpClient, isWorkerSessionNotFound } from '../../src/main/agy/acp-client'
import { RpcError } from '../../src/main/agy/jsonrpc'
import type { McpServerSpec } from '../../src/shared/types'

const FAKE = resolve(__dirname, '../fixtures/fake-agy.mjs')
const TURN1: unknown[] = JSON.parse(
  readFileSync(resolve(__dirname, '../fixtures/turn1-updates.json'), 'utf8')
)
const MCP: McpServerSpec = { name: 'agyhost', command: 'node', args: ['x.mjs'], env: [] }

let client: AcpClient
let logFile: string

beforeEach(async () => {
  logFile = join(mkdtempSync(join(tmpdir(), 'fake-agy-')), 'log.jsonl')
  process.env.FAKE_AGY_LOG = logFile
  client = AcpClient.spawn(process.execPath, [FAKE])
  await client.initialize()
})
afterEach(() => client.dispose())

const logged = () =>
  readFileSync(logFile, 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l))

test('newSession returns config options and tier, sends prompt append + mcpServers', async () => {
  const init = await client.newSession('C:\\w', [MCP], 'X')
  expect(init.configOptions.some((o) => o.id === 'mode')).toBe(true)
  expect(init.tierName).toBe('Antigravity Starter Quota')
  const req = logged().find((m) => m.method === 'session/new')
  expect(req.params._meta.antigravity.systemPrompt.append).toBe('X')
  expect(req.params.mcpServers[0].name).toBe('agyhost')
  expect(req.params.cwd).toBe('C:\\w')
})

test('initialize returns agent info: login methods, prompt capabilities, logout support', async () => {
  const c = AcpClient.spawn(process.execPath, [FAKE])
  try {
    const info = await c.initialize()
    expect(info.name).toBe('Antigravity ACP Server')
    expect(info.version).toBe('1.5.9')
    expect(info.authMethods.map((m) => m.id)).toEqual([
      'oauth-personal',
      'oauth-business',
      'gemini-api-key',
      'agent-platform'
    ])
    expect(info.promptCapabilities).toEqual({
      image: true,
      audio: false,
      embeddedContext: true
    })
    expect(c.canPromptAudio).toBe(false)
    expect(info.canLogout).toBe(true)
    expect(info.canLoadSession).toBe(true)
    expect(info.canResumeSession).toBe(true)
    expect(info.canAdditionalDirectories).toBe(true)
    expect(info.canForkSession).toBe(false)
  } finally {
    c.dispose()
  }
})

test('newSession and loadSession return the full tier', async () => {
  const tier = {
    name: 'Antigravity Starter Quota',
    id: 'g1-plus-tier',
    upgradeUri: 'https://antigravity.google/g1-upgrade'
  }
  expect((await client.newSession('C:\\w', [MCP], 'X')).tier).toEqual(tier)
  expect((await client.loadSession('s-old', 'C:\\w', [MCP], 'X')).tier).toEqual(tier)
})

test('logout and authenticate send the ACP auth calls', async () => {
  await client.logout()
  await client.authenticate('oauth-personal')
  const calls = logged().filter((m) => m.method === 'logout' || m.method === 'authenticate')
  expect(calls).toEqual([
    { method: 'logout', params: {} },
    { method: 'authenticate', params: { methodId: 'oauth-personal' } }
  ])
})

test('initialize does not declare fs/terminal capabilities', () => {
  const req = logged().find((m) => m.method === 'initialize')
  expect(req.params.protocolVersion).toBe(1)
  expect(req.params.clientCapabilities?.fs).toBeUndefined()
  expect(req.params.clientCapabilities?.terminal).toBeUndefined()
})

test('prompt(replay) emits every update then end_turn', async () => {
  const { sessionId } = await client.newSession('C:\\w', [MCP], 'X')
  const seen: unknown[] = []
  client.on('update', (sid: string, u: unknown) => {
    expect(sid).toBe(sessionId)
    seen.push(u)
  })
  const r = await client.prompt(sessionId, 'replay')
  expect(r.stopReason).toBe('end_turn')
  expect(seen.length).toBe(TURN1.length)
})

test('prompt(needs-permission) routes request_permission to the handler', async () => {
  const { sessionId } = await client.newSession('C:\\w', [MCP], 'X')
  const kinds: string[][] = []
  client.onPermissionRequest(async (p) => {
    kinds.push(p.options.map((o) => o.kind))
    return { outcome: { outcome: 'selected', optionId: 'allow' } }
  })
  const r = await client.prompt(sessionId, 'needs-permission')
  expect(kinds).toEqual([['allow_once', 'reject_once']])
  expect(r.stopReason).toBe('end_turn')
})

test('cancel ends a hanging prompt with cancelled', async () => {
  const { sessionId } = await client.newSession('C:\\w', [MCP], 'X')
  const p = client.prompt(sessionId, 'hang')
  await new Promise((r) => setTimeout(r, 50))
  client.cancel(sessionId)
  expect((await p).stopReason).toBe('cancelled')
})

test('crash rejects the prompt and emits exit with the code', async () => {
  const { sessionId } = await client.newSession('C:\\w', [MCP], 'X')
  const exited = new Promise<number | null>((r) => client.on('exit', r))
  await expect(client.prompt(sessionId, 'crash')).rejects.toThrow('agent exited')
  expect(await exited).toBe(3)
})

test('listSessions maps session/list', async () => {
  expect(await client.listSessions()).toEqual([
    { sessionId: 's-old', title: 'Old one', cwd: 'C:\\w' }
  ])
})

test('loadSession sends sessionId, cwd and the same _meta', async () => {
  const init = await client.loadSession('s-old', 'C:\\w', [MCP], 'X')
  expect(init.sessionId).toBe('s-old')
  const req = logged().find((m) => m.method === 'session/load')
  expect(req.params).toMatchObject({
    sessionId: 's-old',
    cwd: 'C:\\w',
    _meta: { antigravity: { systemPrompt: { append: 'X' } } }
  })
})

test('setConfigOption sends session/set_config_option', async () => {
  const { sessionId } = await client.newSession('C:\\w', [MCP], 'X')
  await client.setConfigOption(sessionId, 'mode', 'plan')
  expect(logged().find((m) => m.method === 'session/set_config_option').params).toEqual({
    sessionId,
    configId: 'mode',
    value: 'plan'
  })
})

test.each([undefined, false, 'true'])(
  'loadSession requires explicit capability, got %j',
  async (loadSession) => {
    const request = vi.fn(async () => ({ agentCapabilities: { loadSession } }))
    const c = new AcpClient({ onRequest: vi.fn(), onNotification: vi.fn(), request } as never)
    expect((await c.initialize()).canLoadSession).toBe(false)
    await expect(c.loadSession('s', 'C:/repo', [], '')).rejects.toThrow('MCP_NO_LOAD')
    expect(request).toHaveBeenCalledTimes(1)
  }
)

test('resumeSession sends session/resume with sessionId, cwd, mcpServers and _meta when advertised', async () => {
  expect(client.canResumeSession).toBe(true)
  const init = await client.resumeSession('s-util', 'C:\\w', [], '')
  expect(init.sessionId).toBe('s-util')
  expect(init.configOptions.some((o) => o.id === 'model')).toBe(true)
  const req = logged().find((m) => m.method === 'session/resume')
  expect(req.params).toMatchObject({
    sessionId: 's-util',
    cwd: 'C:\\w',
    mcpServers: [],
    _meta: { antigravity: { systemPrompt: { append: '' } } }
  })
})

test('resumeSession ignores non-standard snake_case session_capabilities.resume', async () => {
  const request = vi.fn(async () => ({
    agentCapabilities: { session_capabilities: { resume: {} } }
  }))
  const c = new AcpClient({ onRequest: vi.fn(), onNotification: vi.fn(), request } as never)
  const info = await c.initialize()
  expect(info.canResumeSession).toBe(false)
  expect(c.canResumeSession).toBe(false)
})

test.each([undefined, null, false, [], 'true'])(
  'resumeSession requires explicit object capability, got %j',
  async (resume) => {
    const request = vi.fn(async () => ({
      agentCapabilities: { sessionCapabilities: { resume } }
    }))
    const c = new AcpClient({ onRequest: vi.fn(), onNotification: vi.fn(), request } as never)
    await c.initialize()
    expect(c.canResumeSession).toBe(false)
    await expect(c.resumeSession('s', 'C:/repo', [], '')).rejects.toThrow('SESSION_NO_RESUME')
    expect(request).toHaveBeenCalledTimes(1)
  }
)

test('forwards normalized additionalDirectories on new, load, resume, and fork when advertised', async () => {
  const prev = process.env.FAKE_AGY_CAP_FORK
  process.env.FAKE_AGY_CAP_FORK = '1'
  const forkLog = join(mkdtempSync(join(tmpdir(), 'fake-agy-fork-')), 'log.jsonl')
  process.env.FAKE_AGY_LOG = forkLog
  const c = AcpClient.spawn(process.execPath, [FAKE])
  try {
    const info = await c.initialize()
    expect(info.canAdditionalDirectories).toBe(true)
    expect(info.canForkSession).toBe(true)
    expect(c.canAdditionalDirectories).toBe(true)
    expect(c.canForkSession).toBe(true)

    const dirs = ['C:/w/', 'C:/Shared/Lib/', 'c:\\shared\\lib', 'relative/skip', 'D:\\Docs']
    const expected = ['C:\\Shared\\Lib', 'D:\\Docs']

    const created = await c.newSession('C:\\w', [MCP], 'X', dirs)
    await c.loadSession('s-old', 'C:\\w', [MCP], 'X', dirs)
    await c.resumeSession('s-old', 'C:\\w', [MCP], 'X', dirs)
    const forked = await c.forkSession(created.sessionId, 'C:\\w', [MCP], 'X', dirs)
    expect(forked.sessionId).not.toBe(created.sessionId)
    expect(forked.configOptions.some((o) => o.id === 'model')).toBe(true)

    const entries = readFileSync(forkLog, 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l))
    for (const method of ['session/new', 'session/load', 'session/resume', 'session/fork']) {
      const req = entries.find((m) => m.method === method)
      expect(req.params.additionalDirectories, method).toEqual(expected)
    }
    expect(entries.find((m) => m.method === 'session/fork').params).toMatchObject({
      sessionId: created.sessionId,
      cwd: 'C:\\w',
      _meta: { antigravity: { systemPrompt: { append: 'X' } } }
    })

    // Empty or primary-only list omits additionalDirectories.
    await c.newSession('C:\\w', [MCP], 'X', ['c:/w'])
    const lastNew = readFileSync(forkLog, 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l))
      .filter((m) => m.method === 'session/new')
      .at(-1)
    expect(lastNew.params).not.toHaveProperty('additionalDirectories')
  } finally {
    c.dispose()
    if (prev === undefined) delete process.env.FAKE_AGY_CAP_FORK
    else process.env.FAKE_AGY_CAP_FORK = prev
    process.env.FAKE_AGY_LOG = logFile
  }
})

test('omits additionalDirectories and rejects forkSession when capabilities are absent', async () => {
  const request = vi.fn(async (method: string) =>
    method === 'initialize'
      ? { agentCapabilities: { sessionCapabilities: { additionalDirectories: false, fork: [] } } }
      : { sessionId: 's1', configOptions: [] }
  )
  const c = new AcpClient({ onRequest: vi.fn(), onNotification: vi.fn(), request } as never)
  const info = await c.initialize()
  expect(info.canAdditionalDirectories).toBe(false)
  expect(info.canForkSession).toBe(false)
  expect(c.canAdditionalDirectories).toBe(false)
  expect(c.canForkSession).toBe(false)

  await c.newSession('C:\\w', [], 'X', ['D:\\Lib'])
  expect(request).toHaveBeenLastCalledWith('session/new', {
    cwd: 'C:\\w',
    mcpServers: [],
    _meta: { antigravity: { systemPrompt: { append: 'X' } } }
  })
  await expect(c.forkSession('s1', 'C:\\w', [], 'X', ['D:\\Lib'])).rejects.toThrow(
    'SESSION_NO_FORK'
  )
})

describe('isWorkerSessionNotFound', () => {
  const id = 'b7920afa-ff52-4788-a05b-496e28586645'

  test('matches exact trimmed case-sensitive worker error for the session id', () => {
    expect(isWorkerSessionNotFound(new RpcError(`Session not found: ${id}`, -32603), id)).toBe(true)
    expect(isWorkerSessionNotFound(new Error(`  Session not found: ${id}\n`), id)).toBe(true)
  })

  test('matches ids containing regex metacharacters literally', () => {
    const tricky = 'a.b+c(d)[e]$^'
    expect(isWorkerSessionNotFound(new Error(`Session not found: ${tricky}`), tricky)).toBe(true)
    expect(isWorkerSessionNotFound(new Error('Session not found: aXb+c(d)[e]$^'), tricky)).toBe(
      false
    )
  })

  test('rejects belongs-to-another-app, mismatched ids, casing diffs, empty id, and non-errors', () => {
    expect(
      isWorkerSessionNotFound(
        new RpcError(
          `Session not found: ${id} belongs to another app (app data dir "other") and cannot be loaded or resumed here`,
          -32603
        ),
        id
      )
    ).toBe(false)
    expect(
      isWorkerSessionNotFound(
        new Error('Session not found: 00000000-0000-0000-0000-000000000000'),
        id
      )
    ).toBe(false)
    expect(isWorkerSessionNotFound(new Error(`session not found: ${id}`), id)).toBe(false)
    expect(isWorkerSessionNotFound(new Error(`Session not found: ${id.toUpperCase()}`), id)).toBe(
      false
    )
    expect(isWorkerSessionNotFound(new Error('Session not found: '), '')).toBe(false)
    expect(isWorkerSessionNotFound(`Session not found: ${id}`, id)).toBe(false)
    expect(isWorkerSessionNotFound(null, id)).toBe(false)
  })
})

test('initialize detects promptCapabilities.audio when advertised', async () => {
  const request = vi.fn(async () => ({
    agentCapabilities: { promptCapabilities: { image: true, audio: true, embeddedContext: true } }
  }))
  const c = new AcpClient({ onRequest: vi.fn(), onNotification: vi.fn(), request } as never)
  const info = await c.initialize()
  expect(info.promptCapabilities).toEqual({ image: true, audio: true, embeddedContext: true })
  expect(c.canPromptAudio).toBe(true)
})
