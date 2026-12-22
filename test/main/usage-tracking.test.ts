import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { AcpClient } from '../../src/main/agy/acp-client'
import { HostBridgeServer } from '../../src/main/bridge/bridge-server'
import { PromptQueue } from '../../src/main/queue'
import { SessionManager, type ManagerEvent } from '../../src/main/session-manager'
import { normalizeCwd } from '../../src/shared/paths'
import type { UsageEntry } from '../../src/shared/usage-summary'

const FAKE = resolve(__dirname, '../fixtures/fake-agy.mjs')
const MCP_SCRIPT = resolve(__dirname, '../../resources/agyhost-mcp.mjs')

let acp: AcpClient
let bridge: HostBridgeServer
let manager: SessionManager
let entries: UsageEntry[]
let events: ManagerEvent[]

beforeEach(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'usagetrack-'))
  process.env.FAKE_AGY_LOG = join(dir, 'fake.jsonl')
  acp = AcpClient.spawn(process.execPath, [FAKE])
  await acp.initialize()
  const queue = new PromptQueue(join(dir, 'queue.json'))
  queue.load()
  entries = []
  events = []
  bridge = new HostBridgeServer((k, t, a) => manager.handleBridgeCall(k, t, a))
  await bridge.start()
  manager = new SessionManager({
    acp,
    bridge,
    queue,
    nodeExecPath: process.execPath,
    mcpScriptPath: MCP_SCRIPT,
    usageLog: { append: (e) => entries.push(e) }
  })
  manager.on('event', (e: ManagerEvent) => events.push(e))
})
afterEach(async () => {
  acp.dispose()
  await bridge.stop()
})

async function waitFor<T>(fn: () => T | undefined | false, ms = 8000): Promise<T> {
  const start = Date.now()
  for (;;) {
    const v = fn()
    if (v) return v
    if (Date.now() - start > ms) throw new Error('timed out waiting')
    await new Promise((r) => setTimeout(r, 10))
  }
}

test('a finished turn is logged with model, tool calls and context used', async () => {
  const { sessionId } = await manager.newSession('C:\\w')
  await manager.setConfig(sessionId, 'model', 'claude-sonnet-4-6')
  const before = Date.now()
  manager.send(sessionId, 'replay')
  const e = await waitFor(() => entries[0])
  expect(e).toMatchObject({
    sessionId,
    model: 'Claude Sonnet 4.6 (Thinking)',
    thought: 'high',
    mode: 'default',
    stopReason: 'end_turn',
    toolCalls: 4,
    contextUsed: 10676,
    quotaError: false
  })
  expect(e.at).toBeGreaterThanOrEqual(before)
  expect(e.durationMs).toBeGreaterThanOrEqual(0)
  expect(events.find((ev) => ev.type === 'host' && ev.event.kind === 'turn_end')).toMatchObject({
    event: { durationMs: e.durationMs }
  })
})

test('a finished turn logs agy token usage and the session folder', async () => {
  const { sessionId } = await manager.newSession('C:\\w')
  manager.send(sessionId, 'with-usage')
  const e = await waitFor(() => entries[0])
  expect(e).toMatchObject({
    inputTokens: 1200,
    outputTokens: 300,
    cachedReadTokens: 800,
    thoughtTokens: 50,
    totalTokens: 2300,
    cwd: normalizeCwd('C:\\w')
  })
  expect(e).not.toHaveProperty('bogus')
  expect(e).not.toHaveProperty('nothing')
})

test('a turn without usage (error, or agy sent none) logs no token fields', async () => {
  const { sessionId } = await manager.newSession('C:\\w')
  manager.send(sessionId, 'replay')
  const ok = await waitFor(() => entries[0])
  expect(ok.inputTokens).toBeUndefined()
  expect(ok.totalTokens).toBeUndefined()
  expect(ok.cwd).toBe(normalizeCwd('C:\\w'))
  manager.send(sessionId, 'quota-error')
  const err = await waitFor(() => entries[1])
  expect(err.inputTokens).toBeUndefined()
  expect(err.cwd).toBe(normalizeCwd('C:\\w'))
})

test('a cancelled turn is logged as cancelled', async () => {
  const { sessionId } = await manager.newSession('C:\\w')
  manager.send(sessionId, 'hang')
  await waitFor(() => events.some((x) => x.type === 'host' && x.event.kind === 'turn_start'))
  manager.cancel(sessionId)
  const e = await waitFor(() => entries[0])
  expect(e.stopReason).toBe('cancelled')
})

test('a quota error is logged as one', async () => {
  const { sessionId } = await manager.newSession('C:\\w')
  manager.send(sessionId, 'quota-error')
  const e = await waitFor(() => entries[0])
  expect(e).toMatchObject({ stopReason: 'error', quotaError: true, toolCalls: 0 })
})

test('a failing log write never breaks the turn', async () => {
  const m2 = new SessionManager({
    acp,
    bridge,
    queue: new PromptQueue(join(mkdtempSync(join(tmpdir(), 'q-')), 'q.json')),
    nodeExecPath: process.execPath,
    mcpScriptPath: MCP_SCRIPT,
    usageLog: {
      append: () => {
        throw new Error('disk full')
      }
    }
  })
  const seen: ManagerEvent[] = []
  m2.on('event', (e: ManagerEvent) => seen.push(e))
  const { sessionId } = await m2.newSession('C:\\w')
  m2.send(sessionId, 'replay')
  await waitFor(() => seen.some((x) => x.type === 'host' && x.event.kind === 'turn_end'))
  m2.dispose()
})

test('the tier agy reports on new and load is passed on', async () => {
  const tiers: unknown[] = []
  const m3 = new SessionManager({
    acp,
    bridge,
    queue: new PromptQueue(join(mkdtempSync(join(tmpdir(), 'q-')), 'q.json')),
    nodeExecPath: process.execPath,
    mcpScriptPath: MCP_SCRIPT,
    onTier: (t) => tiers.push(t)
  })
  await m3.newSession('C:\\w')
  await m3.loadSession('s-old', 'C:\\w')
  expect(tiers).toEqual([
    {
      name: 'Antigravity Starter Quota',
      id: 'g1-plus-tier',
      upgradeUri: 'https://antigravity.google/g1-upgrade'
    },
    {
      name: 'Antigravity Starter Quota',
      id: 'g1-plus-tier',
      upgradeUri: 'https://antigravity.google/g1-upgrade'
    }
  ])
  m3.dispose()
})
