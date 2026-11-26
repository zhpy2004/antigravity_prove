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
  const r = await rpc('server/discover', {})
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

test('script never uses fetch (undici headersTimeout would cut long asks)', () => {
  expect(readFileSync(SCRIPT, 'utf8')).not.toContain('fetch(')
})
