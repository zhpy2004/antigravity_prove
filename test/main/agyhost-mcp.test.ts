import { spawn, type ChildProcess } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { HostBridgeServer } from '../../src/main/bridge/bridge-server'

const SCRIPT = resolve(__dirname, '../../resources/agyhost-mcp.mjs')

let server: HostBridgeServer
let child: ChildProcess
const calls: [string, Record<string, unknown>][] = []
let rpc: (method: string, params?: unknown) => Promise<any>

function startScript(env: Record<string, string>) {
  child = spawn(process.execPath, [SCRIPT], {
    env: { ...process.env, ...env },
    stdio: ['pipe', 'pipe', 'inherit']
  })
  const pending = new Map<number, (m: any) => void>()
  createInterface({ input: child.stdout! }).on('line', (l) => {
    const m = JSON.parse(l)
    pending.get(m.id)?.(m)
    pending.delete(m.id)
  })
  let id = 1
  rpc = (method, params) =>
    new Promise((r) => {
      const myId = id++
      pending.set(myId, r)
      child.stdin!.write(JSON.stringify({ jsonrpc: '2.0', id: myId, method, params }) + '\n')
    })
}

beforeEach(async () => {
  calls.length = 0
  server = new HostBridgeServer(async (_k, tool, args) => {
    calls.push([tool, args])
    if (tool === 'ask_choices') return { answers: { Q: 'A' } }
    return {}
  })
  const { url } = await server.start()
  const s = server.registerSession()
  startScript({
    AGY_HOST_BRIDGE_URL: url,
    AGY_HOST_BRIDGE_TOKEN: s.token,
    AGY_HOST_SESSION_KEY: s.hostKey
  })
  const init = await rpc('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 't', version: '0' }
  })
  expect(init.result.serverInfo.name).toBe('agyhost')
  child.stdin!.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
})
afterEach(async () => {
  child.kill()
  await server.stop()
})

const text = (m: any) => m.result.content[0].text as string

test('tools/list exposes exactly the three host tools', async () => {
  const r = await rpc('tools/list', {})
  expect(r.result.tools.map((t: any) => t.name).sort()).toEqual([
    'ask_choices',
    'update_plan',
    'wrap_up'
  ])
})

test('update_plan forwards args without toolSummary', async () => {
  const items = [{ content: 'a', status: 'in_progress' }]
  const r = await rpc('tools/call', { name: 'update_plan', arguments: { items, toolSummary: 'x' } })
  expect(text(r)).toBe('Plan updated.')
  expect(calls).toEqual([['update_plan', { items }]])
})

test('wrap_up returns a short confirmation', async () => {
  const r = await rpc('tools/call', {
    name: 'wrap_up',
    arguments: { recap: 'done', toolSummary: 'y' }
  })
  expect(text(r)).toBe('Wrap-up shown.')
  expect(calls).toEqual([['wrap_up', { recap: 'done' }]])
})

test('ask_choices returns the answers JSON from the host', async () => {
  const questions = [{ question: 'Q', options: [{ label: 'A' }, { label: 'B' }] }]
  const r = await rpc('tools/call', { name: 'ask_choices', arguments: { questions } })
  expect(JSON.parse(text(r))).toEqual({ answers: { Q: 'A' } })
})

test('unknown method → -32601 and the process keeps running', async () => {
  const r = await rpc('not/a/method', {})
  expect(r.error.code).toBe(-32601)
  const again = await rpc('tools/list', {})
  expect(again.result.tools).toHaveLength(3)
})

test('invalid update_plan args → isError result, host not called', async () => {
  const r = await rpc('tools/call', { name: 'update_plan', arguments: { items: [] } })
  expect(r.result.isError).toBe(true)
  expect(calls).toEqual([])
})

test('bridge unreachable → isError result instead of crashing', async () => {
  child.kill()
  startScript({
    AGY_HOST_BRIDGE_URL: 'http://127.0.0.1:1',
    AGY_HOST_BRIDGE_TOKEN: 't',
    AGY_HOST_SESSION_KEY: 'k'
  })
  const r = await rpc('tools/call', { name: 'wrap_up', arguments: { recap: 'x' } })
  expect(r.result.isError).toBe(true)
})

describe('extra tools from AGY_HOST_EXTRA_TOOLS', () => {
  const EXTRA = [
    {
      name: 'fake_note',
      description: 'Take a note',
      inputSchema: { type: 'object', properties: { text: { type: 'string' } } }
    }
  ]
  let url: string
  let hostKey: string
  let token: string
  let seen: [string, Record<string, unknown>][]
  let reply: () => unknown

  async function restart(extra: string | undefined) {
    child.kill()
    startScript({
      AGY_HOST_BRIDGE_URL: url,
      AGY_HOST_BRIDGE_TOKEN: token,
      AGY_HOST_SESSION_KEY: hostKey,
      ...(extra === undefined ? {} : { AGY_HOST_EXTRA_TOOLS: extra })
    })
    await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {} })
  }

  beforeEach(async () => {
    seen = []
    reply = () => ({ ok: true })
    await server.stop()
    server = new HostBridgeServer(async (_k, tool, args) => {
      seen.push([tool, args])
      return reply()
    })
    url = (await server.start()).url
    ;({ hostKey, token } = server.registerSession())
  })

  test('tools/list has the three host tools plus the extra ones', async () => {
    await restart(JSON.stringify(EXTRA))
    const r = await rpc('tools/list', {})
    expect(r.result.tools.map((t: any) => t.name).sort()).toEqual([
      'ask_choices',
      'fake_note',
      'update_plan',
      'wrap_up'
    ])
    expect(r.result.tools.find((t: any) => t.name === 'fake_note')).toEqual(EXTRA[0])
  })

  test('an extra tool forwards its args without toolSummary and returns the result as JSON text', async () => {
    reply = () => ({ got: 1 })
    await restart(JSON.stringify(EXTRA))
    const r = await rpc('tools/call', {
      name: 'fake_note',
      arguments: { text: 'hi', nested: { a: [1] }, toolSummary: 'x' }
    })
    expect(r.result.isError).toBeUndefined()
    expect(JSON.parse(text(r))).toEqual({ got: 1 })
    expect(seen).toEqual([['fake_note', { text: 'hi', nested: { a: [1] } }]])
  })

  test('a null result comes back as the JSON text null', async () => {
    reply = () => undefined
    await restart(JSON.stringify(EXTRA))
    const r = await rpc('tools/call', { name: 'fake_note', arguments: {} })
    expect(text(r)).toBe('null')
  })

  test('a host error becomes an isError result carrying the host message', async () => {
    reply = () => {
      throw new Error('tool exploded')
    }
    await restart(JSON.stringify(EXTRA))
    const r = await rpc('tools/call', { name: 'fake_note', arguments: {} })
    expect(r.result.isError).toBe(true)
    expect(text(r)).toContain('tool exploded')
  })

  test('built-in tools keep their validation when extra tools exist', async () => {
    await restart(JSON.stringify(EXTRA))
    const r = await rpc('tools/call', { name: 'update_plan', arguments: { items: [] } })
    expect(r.result.isError).toBe(true)
    expect(seen).toEqual([])
  })

  test('an extra tool cannot shadow a built-in one', async () => {
    await restart(JSON.stringify([{ name: 'wrap_up', description: 'x', inputSchema: {} }]))
    const r = await rpc('tools/list', {})
    expect(r.result.tools.filter((t: any) => t.name === 'wrap_up')).toHaveLength(1)
    const c = await rpc('tools/call', { name: 'wrap_up', arguments: { recap: 'r' } })
    expect(text(c)).toBe('Wrap-up shown.')
  })

  test.each(['{', '{"a":1}', '[{"name":1}]', 'null'])(
    'unusable AGY_HOST_EXTRA_TOOLS %j leaves only the three host tools',
    async (bad) => {
      await restart(bad)
      const r = await rpc('tools/list', {})
      expect(r.result.tools).toHaveLength(3)
    }
  )

  test('an unknown tool name is still an error', async () => {
    await restart(JSON.stringify(EXTRA))
    const r = await rpc('tools/call', { name: 'fake_other', arguments: {} })
    expect(r.result.isError).toBe(true)
    expect(seen).toEqual([])
  })
})

test('script never uses fetch (undici headersTimeout would cut long asks)', () => {
  expect(readFileSync(SCRIPT, 'utf8')).not.toContain('fetch(')
})

test('legacy negotiation never echoes arbitrary versions and modern discovery is explicit', async () => {
  const init = await rpc('initialize', { protocolVersion: '2099-01-01' })
  expect(init.result.protocolVersion).toBe('2025-11-25')
  const key = 'io.modelcontextprotocol/protocolVersion'
  const result = await rpc('server/discover', { _meta: { [key]: '2026-07-28' } })
  expect(result.result).toMatchObject({
    resultType: 'complete',
    cacheScope: 'private',
    ttlMs: 0,
    capabilities: { tools: {} }
  })
  expect(result.result.supportedVersions).toContain('2026-07-28')
  expect((await rpc('tools/list', { _meta: { [key]: '2026-07-28' } })).result.resultType).toBe(
    'complete'
  )
  expect((await rpc('server/discover', { _meta: { [key]: '2099-01-01' } })).error.code).toBe(-32022)
})
