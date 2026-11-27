import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { AcpClient } from '../../src/main/agy/acp-client'
import { HostBridgeServer } from '../../src/main/bridge/bridge-server'
import { PromptQueue } from '../../src/main/queue'
import { SessionManager, formatAskAnswers, type ManagerEvent } from '../../src/main/session-manager'
import type { HostEvent } from '../../src/shared/types'

// agy cuts every MCP tool call off at 3 minutes (measured 2026-11-27), so ask_choices waits
// only a while in-turn; after that the card stays open and a late answer goes out as a message.

const FAKE = resolve(__dirname, '../fixtures/fake-agy.mjs')
const MCP_SCRIPT = resolve(__dirname, '../../resources/agyhost-mcp.mjs')

let acp: AcpClient
let bridge: HostBridgeServer
let manager: SessionManager
let events: ManagerEvent[]
let logFile: string

beforeEach(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'askdefer-'))
  logFile = join(dir, 'fake.jsonl')
  process.env.FAKE_AGY_LOG = logFile
  acp = AcpClient.spawn(process.execPath, [FAKE])
  await acp.initialize()
  const queue = new PromptQueue(join(dir, 'queue.json'))
  queue.load()
  events = []
  bridge = new HostBridgeServer((k, t, a) => manager.handleBridgeCall(k, t, a))
  await bridge.start()
  manager = new SessionManager({
    acp,
    bridge,
    queue,
    nodeExecPath: process.execPath,
    mcpScriptPath: MCP_SCRIPT,
    askWaitMs: 400
  })
  manager.on('event', (e: ManagerEvent) => events.push(e))
})
afterEach(async () => {
  acp.dispose()
  await bridge.stop()
})

const hostEvents = (kind?: HostEvent['kind']) =>
  events.flatMap((e) => (e.type === 'host' && (!kind || e.event.kind === kind) ? [e.event] : []))
async function waitFor<T>(fn: () => T | undefined | false, ms = 8000): Promise<T> {
  const start = Date.now()
  for (;;) {
    const v = fn()
    if (v) return v
    if (Date.now() - start > ms) throw new Error('timed out waiting')
    await new Promise((r) => setTimeout(r, 10))
  }
}
const logged = (): { method: string; params: Record<string, unknown> }[] =>
  existsSync(logFile)
    ? readFileSync(logFile, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l))
    : []
const turnEnds = () => hostEvents('turn_end')
const prompts = () =>
  logged()
    .filter((m) => m.method === 'session/prompt')
    .map((m) => (m.params.prompt as { text: string }[]).map((p) => p.text).join(''))

test('unanswered past the wait: the tool says "deferred", the turn ends, the card stays open', async () => {
  const { sessionId } = await manager.newSession('C:\\w')
  manager.send(sessionId, 'ask-then-end')
  const ask = await waitFor(() => hostEvents('ask')[0] as Extract<HostEvent, { kind: 'ask' }>)
  const result = await waitFor(() => logged().find((m) => m.method === 'fake/ask_result'))
  const text = (result.params.content as { text: string }[])[0].text
  expect(JSON.parse(text)).toMatchObject({ deferred: true })
  expect(text).toMatch(/end your turn/i)
  expect(hostEvents('ask_deferred')).toEqual([{ kind: 'ask_deferred', askId: ask.askId }])
  await waitFor(() => turnEnds().length === 1)
  // the turn ending must not cancel the deferred card
  expect(hostEvents('ask_resolved')).toEqual([])
})

test('answering a deferred card sends the answer as the next message', async () => {
  const { sessionId } = await manager.newSession('C:\\w')
  manager.send(sessionId, 'ask-then-end')
  const ask = await waitFor(() => hostEvents('ask')[0] as Extract<HostEvent, { kind: 'ask' }>)
  await waitFor(() => turnEnds().length === 1)
  manager.answerAsk(sessionId, ask.askId, { 'Red or Blue?': 'Blue' })
  expect(hostEvents('ask_resolved')).toEqual([
    { kind: 'ask_resolved', askId: ask.askId, answers: { 'Red or Blue?': 'Blue' } }
  ])
  const sent = await waitFor(() => prompts().find((p) => p.includes('Red or Blue?')))
  expect(sent).toBe(formatAskAnswers(ask.questions, { 'Red or Blue?': 'Blue' }))
  // answering twice does nothing
  manager.answerAsk(sessionId, ask.askId, { 'Red or Blue?': 'Red' })
  expect(hostEvents('ask_resolved')).toHaveLength(1)
})

test('answer text lists each question with its answer', () => {
  const qs = [
    { question: 'Color?', options: [{ label: 'Red' }, { label: 'Blue' }] },
    { question: 'Sizes?', options: [{ label: 'S' }, { label: 'M' }], multiSelect: true }
  ]
  expect(formatAskAnswers(qs, { 'Color?': 'Blue', 'Sizes?': ['S', 'M'] })).toBe(
    'My answers to your earlier question:\n- Color? → Blue\n- Sizes? → S, M'
  )
})
