import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { AcpClient } from '../../src/main/agy/acp-client'
import { AppSettingsStore } from '../../src/main/app-settings'
import { HostBridgeServer } from '../../src/main/bridge/bridge-server'
import { HostServices } from '../../src/main/host-services'
import { PromptQueue } from '../../src/main/queue'
import { SessionManager, type ManagerEvent } from '../../src/main/session-manager'
import { UsageLog } from '../../src/main/usage-log'
import type { HostBroadcast } from '../../src/shared/ipc-contract'
import { normalizeCwd } from '../../src/shared/paths'
import type { HostEvent } from '../../src/shared/types'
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

test('direct /usage turn captures response text, skips usageLog, and resets for the next turn', async () => {
  const { sessionId } = await manager.newSession('C:\\w')
  manager.send(sessionId, '/usage')
  const usageEnd = await waitFor(
    () =>
      events.find(
        (ev): ev is Extract<ManagerEvent, { type: 'host' }> =>
          ev.type === 'host' && ev.event.kind === 'turn_end'
      )?.event
  )
  expect(entries).toHaveLength(0)
  expect(usageEnd).toMatchObject({
    kind: 'turn_end',
    skipQuotaRefresh: true,
    usageCommandText:
      '### Quota\n- **Gemini Models**\n  - Weekly Limit Remaining: 52% (resets 2026-12-27 08:53:45 UTC)\n'
  })

  manager.send(sessionId, 'replay')
  const normalEntry = await waitFor(() => entries[0])
  expect(normalEntry.stopReason).toBe('end_turn')
  const turnEnds = events.filter(
    (ev): ev is Extract<ManagerEvent, { type: 'host' }> =>
      ev.type === 'host' && ev.event.kind === 'turn_end'
  )
  expect(turnEnds).toHaveLength(2)
  expect(turnEnds[1].event).not.toHaveProperty('skipQuotaRefresh')
  expect(turnEnds[1].event).not.toHaveProperty('usageCommandText')
})

test('end-to-end: in-session /usage updates Account Quota via HostServices without logging a turn or running CLI refresh, and falls back when unparseable', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'usage-e2e-'))
  const usageLog = new UsageLog(join(dir, 'usage-log.jsonl'))
  const settings = new AppSettingsStore(join(dir, 'settings.json'))
  const baseUsage = {
    groups: [
      {
        name: 'Gemini Models',
        description: 'Models within this group: Gemini 3.8 Flash',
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
  settings.patch({
    lastQuota: { data: baseUsage, text: 'seed', fetchedAt: 1_000 }
  })
  const sent: HostBroadcast[] = []
  const cliRun = vi.fn(async () => ({
    ok: true as const,
    command: 'usage' as const,
    data: baseUsage,
    text: 'cli-fallback',
    fetchedAt: 50_000
  }))
  const host = new HostServices({
    settings,
    cli: { run: cliRun, changelog: vi.fn() } as never,
    broadcast: (e) => sent.push(e),
    applyTheme: () => {},
    usageLog,
    now: () => 25_000
  })
  const queue = new PromptQueue(join(dir, 'queue.json'))
  queue.load()
  const m = new SessionManager({
    acp,
    bridge,
    queue,
    nodeExecPath: process.execPath,
    mcpScriptPath: MCP_SCRIPT,
    usageLog
  })
  const seen: ManagerEvent[] = []
  m.on('event', (e: ManagerEvent) => {
    seen.push(e)
    host.onManagerEvent(e)
  })
  try {
    const { sessionId } = await m.newSession('C:\\w')
    m.send(sessionId, '/usage')
    await waitFor(() => seen.some((ev) => ev.type === 'host' && ev.event.kind === 'turn_end'))
    expect(usageLog.read(0)).toEqual([])
    expect(cliRun).not.toHaveBeenCalled()
    expect(settings.get().lastQuota?.fetchedAt).toBe(25_000)
    expect(settings.get().lastQuota?.text).toContain('52%')
    expect(sent).toContainEqual(
      expect.objectContaining({
        type: 'cli',
        result: expect.objectContaining({ ok: true, fetchedAt: 25_000 })
      })
    )
    expect(sent.filter((e) => e.type === 'quota-refresh')).toEqual([])

    // Unparseable /usage response skips usageLog and falls back to forced CLI refresh.
    const spy = vi.spyOn(acp, 'prompt').mockImplementationOnce(async (sid) => {
      acp.emit('update', sid, {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: 'Quota info unavailable' }
      })
      return { stopReason: 'end_turn' }
    })
    m.send(sessionId, '  /USAGE\n')
    await waitFor(() => cliRun.mock.calls.length === 1)
    spy.mockRestore()
    expect(usageLog.read(0)).toEqual([])
    expect(cliRun).toHaveBeenCalledWith('usage', { force: true })
  } finally {
    m.dispose()
    host.dispose()
  }
})

test('/usage edge cases: queued, extra text, attachments, cancelled, error, exit, and 64 KB cap', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'usage-edge-'))
  const file = join(dir, 'note.txt')
  writeFileSync(file, 'hello')
  const { sessionId } = await manager.newSession('C:\\w')
  const turnEnds = () =>
    events.flatMap((ev) =>
      ev.type === 'host' && ev.event.kind === 'turn_end'
        ? [ev.event as Extract<HostEvent, { kind: 'turn_end' }>]
        : []
    )

  // Queued whitespace/uppercase /usage is still recognized and excluded from usageLog.
  manager.send(sessionId, 'hang')
  await waitFor(() => events.some((ev) => ev.type === 'host' && ev.event.kind === 'turn_start'))
  const promptSpy = vi.spyOn(acp, 'prompt')
  promptSpy.mockImplementationOnce(async (sid) => {
    acp.emit('update', sid, {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: 'x'.repeat(70_000) }
    })
    return { stopReason: 'end_turn' }
  })
  expect(manager.send(sessionId, '  /USAGE\n')).toBe('queued')
  // Wait for cancel to finish first turn; sendNow jumps into the queued /usage.
  const queuedId = manager.queueList(sessionId)[0].id
  manager.sendNow(sessionId, queuedId)
  await waitFor(() => turnEnds().length === 2)
  expect(entries).toHaveLength(1) // only the cancelled 'hang' turn
  expect(turnEnds()[1].skipQuotaRefresh).toBe(true)
  expect(turnEnds()[1].usageCommandText).toHaveLength(64 * 1024)

  // Extra text or attachments treat the turn as a normal prompt.
  manager.send(sessionId, '/usage extra')
  await waitFor(() => turnEnds().length === 3)
  expect(entries).toHaveLength(2)
  expect(turnEnds()[2]).not.toHaveProperty('skipQuotaRefresh')

  manager.send(sessionId, '/usage', [{ kind: 'file', path: file, name: 'note.txt' }])
  await waitFor(() => turnEnds().length === 4)
  expect(entries).toHaveLength(3)
  expect(turnEnds()[3]).not.toHaveProperty('skipQuotaRefresh')

  // Cancelled /usage after a partial chunk omits usageCommandText and skips usageLog.
  let resolveCancel!: (r: { stopReason: 'cancelled' }) => void
  promptSpy.mockImplementationOnce(async (sid) => {
    acp.emit('update', sid, {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: '### Quota\n- **Gemini Models**\n' }
    })
    return new Promise((res) => {
      resolveCancel = res
    })
  })
  manager.send(sessionId, '/usage')
  await waitFor(() => Boolean(resolveCancel))
  manager.cancel(sessionId)
  resolveCancel({ stopReason: 'cancelled' })
  await waitFor(() => turnEnds().length === 5)
  expect(entries).toHaveLength(3)
  expect(turnEnds()[4].skipQuotaRefresh).toBe(true)
  expect(turnEnds()[4]).not.toHaveProperty('usageCommandText')

  // Prompt RPC error during /usage skips usageLog and resets flags for the next turn.
  promptSpy.mockRejectedValueOnce(new Error('boom'))
  manager.send(sessionId, '/usage')
  await waitFor(() => events.some((ev) => ev.type === 'host' && ev.event.kind === 'turn_error'))
  expect(entries).toHaveLength(3)

  // Next normal turn after error is logged normally.
  manager.send(sessionId, 'replay')
  await waitFor(() => turnEnds().length === 6)
  expect(entries).toHaveLength(4)
  expect(turnEnds()[5]).not.toHaveProperty('skipQuotaRefresh')

  // agent_exit during /usage skips usageLog cleanly.
  promptSpy.mockImplementationOnce(() => new Promise(() => {}))
  manager.send(sessionId, '/usage')
  await waitFor(() => manager.isRunning(sessionId))
  acp.emit('exit', 1)
  await waitFor(() => events.some((ev) => ev.type === 'host' && ev.event.kind === 'agent_exit'))
  expect(entries).toHaveLength(4)
})

test('/usage omits skipQuotaRefresh on empty end_turn and strips ANSI + masks secrets before 64 KB truncation', async () => {
  const { sessionId } = await manager.newSession('C:\\w')
  const turnEnds = () =>
    events.flatMap((ev) =>
      ev.type === 'host' && ev.event.kind === 'turn_end'
        ? [ev.event as Extract<HostEvent, { kind: 'turn_end' }>]
        : []
    )
  const promptSpy = vi.spyOn(acp, 'prompt')

  // Empty end_turn must NOT suppress fallback quota refresh.
  promptSpy.mockImplementationOnce(async () => ({ stopReason: 'end_turn' }))
  manager.send(sessionId, '/usage')
  await waitFor(() => turnEnds().length === 1)
  expect(turnEnds()[0]).not.toHaveProperty('skipQuotaRefresh')
  expect(turnEnds()[0]).not.toHaveProperty('usageCommandText')

  // ANSI escape sequences and secrets spanning chunk boundaries & 64 KB cap are sanitized first.
  const pad = 'a'.repeat(64 * 1024 - 12)
  promptSpy.mockImplementationOnce(async (sid) => {
    acp.emit('update', sid, {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: `\u001b[31m${pad}tok` }
    })
    acp.emit('update', sid, {
      sessionUpdate: 'agent_message_chunk',
      content: { text: 'en=SUPERSECRET_CROSS_BOUNDARY Bearer ALSO_SECRET' }
    })
    return { stopReason: 'end_turn' }
  })
  manager.send(sessionId, '/usage')
  await waitFor(() => turnEnds().length === 2)
  const out = turnEnds()[1].usageCommandText ?? ''
  expect(out).toHaveLength(64 * 1024)
  expect(out).not.toContain('\u001b')
  expect(out).not.toContain('SUPERSECRET')
  expect(out).not.toContain('ALSO_SECRET')
  expect(out).toContain('token=••••')
})

test('a finished turn reads token usage defensively from _meta.antigravity.turnUsage and prefers PromptResult.usage', async () => {
  const { sessionId } = await manager.newSession('C:\\w')
  const promptSpy = vi.spyOn(acp, 'prompt')

  // Camel-case _meta.antigravity.turnUsage when result.usage is absent.
  promptSpy.mockImplementationOnce(async () => ({
    stopReason: 'end_turn',
    _meta: {
      antigravity: {
        turnUsage: {
          inputTokens: 900,
          outputTokens: 210,
          cachedReadTokens: 400,
          thoughtTokens: 35,
          totalTokens: 1545,
          bogus: 'ignore',
          invalid: Number.NaN
        }
      }
    }
  }))
  manager.send(sessionId, 'meta-camel')
  const e1 = await waitFor(() => entries[0])
  expect(e1).toMatchObject({
    inputTokens: 900,
    outputTokens: 210,
    cachedReadTokens: 400,
    thoughtTokens: 35,
    totalTokens: 1545
  })
  expect(e1).not.toHaveProperty('bogus')

  // Snake-case fallback keys when camel-case fields are missing.
  promptSpy.mockImplementationOnce(async () => ({
    stopReason: 'end_turn',
    _meta: {
      antigravity: {
        turnUsage: {
          input_tokens: 500,
          output_tokens: 120,
          cache_read_tokens: 200,
          thinking_tokens: 25,
          total_tokens: 845
        }
      }
    }
  }))
  manager.send(sessionId, 'meta-snake')
  const e2 = await waitFor(() => entries[1])
  expect(e2).toMatchObject({
    inputTokens: 500,
    outputTokens: 120,
    cachedReadTokens: 200,
    thoughtTokens: 25,
    totalTokens: 845
  })

  // result.usage takes precedence per key, while _meta.antigravity.turnUsage fills missing keys.
  promptSpy.mockImplementationOnce(async () => ({
    stopReason: 'end_turn',
    usage: {
      inputTokens: 1000,
      outputTokens: Number.POSITIVE_INFINITY
    },
    _meta: {
      antigravity: {
        turnUsage: {
          inputTokens: 111,
          outputTokens: 222,
          totalTokens: 1222
        }
      }
    }
  }))
  manager.send(sessionId, 'meta-precedence')
  const e3 = await waitFor(() => entries[2])
  expect(e3).toMatchObject({
    inputTokens: 1000,
    outputTokens: 222,
    totalTokens: 1222
  })
})
