import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { AcpClient } from '../../src/main/agy/acp-client'
import { RpcError } from '../../src/main/agy/jsonrpc'
import { HostBridgeServer } from '../../src/main/bridge/bridge-server'
import { PromptQueue } from '../../src/main/queue'
import { SessionForks } from '../../src/main/session-forks'
import { WORK_TOOLS, WorkService } from '../../src/main/work-service'
import type { GitService } from '../../src/main/git/git-service'
import { SessionManager, type ManagerEvent } from '../../src/main/session-manager'
import type { Attachment, HostEvent } from '../../src/shared/types'

const FAKE = resolve(__dirname, '../fixtures/fake-agy.mjs')
const MCP_SCRIPT = resolve(__dirname, '../../resources/agyhost-mcp.mjs')

let acp: AcpClient
let bridge: HostBridgeServer
let queue: PromptQueue
let manager: SessionManager
let events: ManagerEvent[]
let logFile: string
let forkDir: string

beforeEach(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mgr-'))
  logFile = join(dir, 'fake.jsonl')
  forkDir = join(dir, 'forks')
  process.env.FAKE_AGY_LOG = logFile
  acp = AcpClient.spawn(process.execPath, [FAKE])
  await acp.initialize()
  queue = new PromptQueue(join(dir, 'queue.json'))
  queue.load()
  events = []
  // The manager installs the bridge handler; construct the bridge through it.
  bridge = new HostBridgeServer((k, t, a) => manager.handleBridgeCall(k, t, a))
  await bridge.start()
  manager = new SessionManager({
    acp,
    bridge,
    queue,
    forks: new SessionForks(forkDir),
    nodeExecPath: process.execPath,
    mcpScriptPath: MCP_SCRIPT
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
const turnEnds = () => hostEvents('turn_end') as Extract<HostEvent, { kind: 'turn_end' }>[]
const logged = () =>
  existsSync(logFile)
    ? readFileSync(logFile, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l))
    : []

test('call-agyhost: plan and wrapup arrive, host tools are auto-approved without cards', async () => {
  const { sessionId } = await manager.newSession('C:\\w')
  expect(manager.send(sessionId, 'call-agyhost')).toBe('sent')
  await waitFor(() => turnEnds().length === 1)
  expect(hostEvents('plan')).toEqual([
    {
      kind: 'plan',
      steps: [
        { content: 'Read files', status: 'completed' },
        { content: 'Write summary', status: 'in_progress' }
      ]
    }
  ])
  expect(hostEvents('wrapup')).toEqual([
    { kind: 'wrapup', recap: 'Did the thing.', actions: [{ label: 'Ship it', prompt: 'ship it' }] }
  ])
  const resolved = hostEvents('permission_resolved') as Extract<
    HostEvent,
    { kind: 'permission_resolved' }
  >[]
  expect(resolved.map((r) => r.resolution)).toEqual(['auto', 'auto'])
  expect(hostEvents('permission')).toEqual([])
  expect(turnEnds()[0].result.stopReason).toBe('end_turn')
})

test('an active agent can save a paused project task over MCP, while plan mode denies the same call', async () => {
  manager.dispose()
  const confirm = vi.fn(async () => false)
  const work = new WorkService(
    {
      manager: () => manager,
      git: {} as GitService,
      emit: vi.fn(),
      confirm,
      archived: () => false,
      archive: async () => false,
      title: () => undefined
    },
    join(forkDir, '..', 'schedules.json')
  )
  manager = new SessionManager({
    acp,
    bridge,
    queue,
    nodeExecPath: process.execPath,
    mcpScriptPath: MCP_SCRIPT,
    dev: {
      tools: WORK_TOOLS,
      model: (id, tool, args, _full, valid) => work.model(id, tool, args, valid)
    }
  })
  manager.on('event', (e: ManagerEvent) => events.push(e))
  const { sessionId } = await manager.newSession(tmpdir())
  manager.send(sessionId, 'schedule-with-agyhost')
  await waitFor(() => turnEnds().length === 1)
  const [row] = work.schedules.rows
  expect(row).toMatchObject({
    parent: sessionId,
    name: 'Weekday check',
    enabled: false,
    mode: 'default'
  })
  expect(hostEvents('permission')).toEqual([])
  const result = logged().find((m) => m.method === 'fake/schedule').params
  expect(JSON.parse(result.content[0].text)).toMatchObject({
    id: row.id,
    enabled: false,
    next: row.next
  })
  expect(confirm).not.toHaveBeenCalled()
  await manager.setConfig(sessionId, 'mode', 'plan')
  manager.send(sessionId, 'schedule-with-agyhost')
  await waitFor(() => turnEnds().length === 2)
  expect(work.schedules.rows).toHaveLength(1)
  expect(
    logged()
      .filter((m) => m.method === 'fake/schedule')
      .at(-1).params.isError
  ).toBe(true)
}, 15000)
test('session/new carries the agyhost server and the system prompt append', async () => {
  await manager.newSession('C:\\w')
  const req = logged().find((m) => m.method === 'session/new')
  expect(req.params.mcpServers[0].name).toBe('agyhost')
  expect(req.params.mcpServers[0].args).toEqual([MCP_SCRIPT])
  expect(req.params._meta.antigravity.systemPrompt.append).toContain('Antigravity Desktop')
})

test('fork snapshots a completed prefix without running anything, replays once and can branch again', async () => {
  const cwd = 'C:\\w'
  const { sessionId: parent } = await manager.newSession(cwd)
  const chunk = (id: string, kind: string, text: string) =>
    acp.emit('update', id, {
      sessionUpdate: kind + '_message_chunk',
      content: { type: 'text', text }
    })
  const prompt = vi.spyOn(acp, 'prompt').mockImplementation(async (id, text) => {
    acp.emit('update', id, {
      sessionUpdate: 'agent_thought_chunk',
      content: { type: 'text', text: 'private scratch' }
    })
    chunk(id, 'agent', 'Answer ' + String(text).slice(-1))
    return { stopReason: 'end_turn' }
  })
  manager.send(parent, 'Question 1')
  await expect(manager.forkSession(parent, 1, 'too soon')).rejects.toThrow('FORK_TURN')
  await waitFor(() => turnEnds().length === 1)
  manager.send(parent, 'Later 2')
  await waitFor(() => turnEnds().length === 2)
  await expect(manager.forkSession(parent, 0, 'bad')).rejects.toThrow('FORK_TURN')
  await expect(manager.forkSession(parent, 1, '  ')).rejects.toThrow('FORK_NAME')
  const create = vi
    .spyOn(acp, 'newSession')
    .mockResolvedValueOnce({ sessionId: parent, configOptions: [] })
  await expect(manager.forkSession(parent, 1, 'Collision')).rejects.toThrow('FORK_EXISTS')
  expect(new SessionForks(forkDir).get(parent)).toBeUndefined()
  create.mockRestore()
  const branch = await manager.forkSession(parent, 1, 'Branch A')
  const id = branch.init.sessionId
  expect(id).not.toBe(parent)
  expect(branch.cwd).toBe(cwd)
  expect(prompt).toHaveBeenCalledTimes(2)
  expect(hostEvents('fork_history')).toEqual([
    expect.objectContaining({
      fork: { parent, turn: 1 },
      turns: [{ user: 'Question 1', assistant: 'Answer 1' }]
    })
  ])
  expect((await manager.listSessions()).find((r) => r.sessionId === id)).toMatchObject({
    cwd,
    title: 'Branch A',
    fork: { parent, turn: 1 }
  })
  expect(new SessionForks(forkDir).get(id)?.turns).toEqual([
    { user: 'Question 1', assistant: 'Answer 1' }
  ])
  manager.send(id, 'Follow up 3')
  await waitFor(() => turnEnds().length === 3)
  const first = String(prompt.mock.calls[2][1])
  expect(first).toContain('Question 1')
  expect(first).toContain('Answer 1')
  expect(first.endsWith('Follow up 3')).toBe(true)
  expect(first).not.toMatch(/Later 2|Answer 2|private scratch/)
  manager.send(id, 'Next 4')
  await waitFor(() => turnEnds().length === 4)
  expect(prompt).toHaveBeenLastCalledWith(id, 'Next 4')
  await expect(manager.loadSession(id, 'D:\\other')).rejects.toThrow('FORK_FOLDER')
  vi.spyOn(acp, 'loadSession').mockImplementation(async (key) => {
    chunk(key, 'user', first.slice(0, 16))
    chunk(key, 'user', first.slice(16))
    chunk(key, 'agent', 'Answer 3')
    return { sessionId: key, configOptions: [] }
  })
  events.length = 0
  await manager.loadSession(id, cwd)
  expect(hostEvents('fork_history')).toHaveLength(1)
  expect(events.find((e) => e.type === 'update')).toMatchObject({
    update: { content: { text: 'Follow up 3' } }
  })
  const nested = await manager.forkSession(id, 2, 'Nested')
  expect(new SessionForks(forkDir).get(nested.init.sessionId)?.turns).toEqual([
    { user: 'Question 1', assistant: 'Answer 1' },
    { user: 'Follow up 3', assistant: 'Answer 3' }
  ])
  expect(manager.cwdOf(parent)).toBe(cwd)
})

test('needs-permission: card, allow for session, second time auto', async () => {
  const { sessionId } = await manager.newSession('C:\\w')
  manager.send(sessionId, 'needs-permission-project')
  const card = await waitFor(
    () => hostEvents('permission')[0] as Extract<HostEvent, { kind: 'permission' }>
  )
  manager.resolvePermission(sessionId, card.requestKey, 'allow', true)
  await waitFor(() => turnEnds().length === 1)
  expect(turnEnds()[0].result.stopReason).toBe('end_turn')
  expect(hostEvents('permission_resolved')).toContainEqual({
    kind: 'permission_resolved',
    requestKey: card.requestKey,
    resolution: 'allowed'
  })

  manager.send(sessionId, 'needs-permission-project')
  await waitFor(() => turnEnds().length === 2)
  expect(hostEvents('permission')).toHaveLength(1)
  expect((hostEvents('permission_resolved').at(-1) as any).resolution).toBe('auto')
})

const permCards = (): Extract<HostEvent, { kind: 'permission' }>[] =>
  hostEvents('permission') as Extract<HostEvent, { kind: 'permission' }>[]

test('a sensitive path asks every time, even after "allow for session"', async () => {
  const { sessionId } = await manager.newSession('C:\\w')
  // Allowing the .env write "for the session" must not remember write_file at all.
  manager.send(sessionId, 'needs-permission-dotenv')
  let card = await waitFor(() => permCards()[0])
  manager.resolvePermission(sessionId, card.requestKey, 'allow', true)
  await waitFor(() => turnEnds().length === 1)
  manager.send(sessionId, 'needs-permission-project')
  card = await waitFor(() => permCards()[1])
  // An ordinary write remembered for the session does not let the .env write through.
  manager.resolvePermission(sessionId, card.requestKey, 'allow', true)
  await waitFor(() => turnEnds().length === 2)
  manager.send(sessionId, 'needs-permission-dotenv')
  card = await waitFor(() => permCards()[2])
  manager.resolvePermission(sessionId, card.requestKey, 'deny', false)
  await waitFor(() => turnEnds().length === 3)
  // The recorded write into ~/.gemini is sensitive too.
  manager.send(sessionId, 'needs-permission')
  card = await waitFor(() => permCards()[3])
  manager.resolvePermission(sessionId, card.requestKey, 'allow', false)
  await waitFor(() => turnEnds().length === 4)
  expect(permCards()).toHaveLength(4)
})

test('deny resolves the card as denied', async () => {
  const { sessionId } = await manager.newSession('C:\\w')
  manager.send(sessionId, 'needs-permission')
  const card = await waitFor(
    () => hostEvents('permission')[0] as Extract<HostEvent, { kind: 'permission' }>
  )
  manager.resolvePermission(sessionId, card.requestKey, 'deny', false)
  await waitFor(() => turnEnds().length === 1)
  expect(hostEvents('permission_resolved')).toContainEqual({
    kind: 'permission_resolved',
    requestKey: card.requestKey,
    resolution: 'denied'
  })
})

test('running: second message is queued, never sent to agy; cancel keeps it; sendNow sends it', async () => {
  const { sessionId } = await manager.newSession('C:\\w')
  manager.send(sessionId, 'hang')
  await waitFor(() => logged().some((m) => m.method === 'session/prompt'))
  expect(manager.send(sessionId, 'second')).toBe('queued')
  expect(manager.queueList(sessionId).map((q) => q.text)).toEqual(['second'])
  await new Promise((r) => setTimeout(r, 50))
  expect(logged().filter((m) => m.method === 'session/prompt')).toHaveLength(1)

  manager.cancel(sessionId)
  await waitFor(() => turnEnds().length === 1)
  expect(turnEnds()[0].result.stopReason).toBe('cancelled')
  await new Promise((r) => setTimeout(r, 50))
  expect(manager.queueList(sessionId).map((q) => q.text)).toEqual(['second'])

  manager.sendNow(sessionId, manager.queueList(sessionId)[0].id)
  await waitFor(() => turnEnds().length === 2)
  const prompts = logged().filter((m) => m.method === 'session/prompt')
  expect(prompts.map((p) => p.params.prompt[0].text)).toEqual(['hang', 'second'])
  expect(manager.queueList(sessionId)).toEqual([])
})

test('sendNow while running cancels and then sends that item', async () => {
  const { sessionId } = await manager.newSession('C:\\w')
  manager.send(sessionId, 'hang')
  await waitFor(() => logged().some((m) => m.method === 'session/prompt'))
  manager.send(sessionId, 'other')
  manager.send(sessionId, 'replay')
  const target = manager.queueList(sessionId)[1]
  manager.sendNow(sessionId, target.id)
  // 'replay' jumps the queue; when it ends normally the remaining 'other' auto-sends.
  await waitFor(() => turnEnds().length === 3)
  expect(turnEnds().map((t) => t.result.stopReason)).toEqual(['cancelled', 'end_turn', 'end_turn'])
  const prompts = logged().filter((m) => m.method === 'session/prompt')
  expect(prompts.map((p) => p.params.prompt[0].text)).toEqual(['hang', 'replay', 'other'])
  expect(manager.queueList(sessionId)).toEqual([])
})

test('send with interrupt=true while running cancels active turn and sends ahead of queued items', async () => {
  const { sessionId } = await manager.newSession('C:\\w')
  manager.send(sessionId, 'hang')
  await waitFor(() => logged().some((m) => m.method === 'session/prompt'))
  manager.send(sessionId, 'other')
  expect(manager.send(sessionId, 'replay', undefined, true)).toBe('queued')
  await waitFor(() => turnEnds().length === 3)
  expect(turnEnds().map((t) => t.result.stopReason)).toEqual(['cancelled', 'end_turn', 'end_turn'])
  const prompts = logged().filter((m) => m.method === 'session/prompt')
  expect(prompts.map((p) => p.params.prompt[0].text)).toEqual(['hang', 'replay', 'other'])
  expect(manager.queueList(sessionId)).toEqual([])
})

test('end_turn auto-sends the next queued message and removes it', async () => {
  const { sessionId } = await manager.newSession('C:\\w')
  manager.send(sessionId, 'replay')
  expect(manager.send(sessionId, 'replay')).toBe('queued')
  await waitFor(() => turnEnds().length === 2)
  expect(manager.queueList(sessionId)).toEqual([])
  expect(hostEvents('turn_start')).toHaveLength(2)
  const queueEvents = events.filter((e) => e.type === 'queue')
  expect(queueEvents.at(-1)).toMatchObject({ type: 'queue', items: [] })
})

test('cancel while an ask is pending resolves it as cancelled and ends the turn', async () => {
  const { sessionId } = await manager.newSession('C:\\w')
  manager.send(sessionId, 'ask-then-hang')
  const ask = await waitFor(() => hostEvents('ask')[0] as Extract<HostEvent, { kind: 'ask' }>)
  expect(ask.questions[0].question).toBe('A or B?')
  manager.cancel(sessionId)
  await waitFor(() => turnEnds().length === 1, 10000)
  expect(hostEvents('ask_resolved')).toEqual([
    { kind: 'ask_resolved', askId: ask.askId, answers: 'cancelled' }
  ])
  expect(turnEnds()[0].result.stopReason).toBe('cancelled')
  const askResult = await waitFor(() => logged().find((m) => m.method === 'fake/ask_result'))
  expect(JSON.parse(askResult.params.content[0].text)).toEqual({ cancelled: true })
}, 15000)

test('answerAsk returns the answers to the model', async () => {
  const { sessionId } = await manager.newSession('C:\\w')
  manager.send(sessionId, 'ask-then-hang')
  const ask = await waitFor(() => hostEvents('ask')[0] as Extract<HostEvent, { kind: 'ask' }>)
  manager.answerAsk(sessionId, ask.askId, { 'A or B?': 'B' })
  const askResult = await waitFor(() => logged().find((m) => m.method === 'fake/ask_result'))
  expect(JSON.parse(askResult.params.content[0].text)).toEqual({ answers: { 'A or B?': 'B' } })
  manager.cancel(sessionId)
  await waitFor(() => turnEnds().length === 1)
})

test('cancel while a permission card is pending resolves it as cancelled', async () => {
  const { sessionId } = await manager.newSession('C:\\w')
  manager.send(sessionId, 'needs-permission')
  const card = await waitFor(
    () => hostEvents('permission')[0] as Extract<HostEvent, { kind: 'permission' }>
  )
  manager.cancel(sessionId)
  await waitFor(() => turnEnds().length === 1)
  expect(hostEvents('permission_resolved')).toContainEqual({
    kind: 'permission_resolved',
    requestKey: card.requestKey,
    resolution: 'cancelled'
  })
  expect(turnEnds()[0].result.stopReason).toBe('cancelled')
})

test('agent crash emits agent_exit and keeps the queue', async () => {
  const { sessionId } = await manager.newSession('C:\\w')
  manager.send(sessionId, 'hang')
  await waitFor(() => logged().some((m) => m.method === 'session/prompt'))
  manager.send(sessionId, 'keep me')
  // kill the agent from the outside (like Task Manager): the hanging prompt never returns
  ;(acp as any).child.kill()
  await waitFor(() => hostEvents('agent_exit').length === 1)
  expect(manager.queueList(sessionId).map((q) => q.text)).toEqual(['keep me'])
  const q2 = new PromptQueue((queue as any).filePath)
  q2.load()
  expect(q2.list(sessionId).map((q) => q.text)).toEqual(['keep me'])
})

test('crash script: prompt rejects, agent_exit is emitted once per session', async () => {
  const a = await manager.newSession('C:\\w')
  const b = await manager.newSession('C:\\w')
  manager.send(a.sessionId, 'crash')
  await waitFor(
    () => events.filter((e) => e.type === 'host' && e.event.kind === 'agent_exit').length === 2
  )
  expect(
    events
      .filter((e) => e.type === 'host' && e.event.kind === 'agent_exit')
      .map((e) => e.sessionId)
      .sort()
  ).toEqual([a.sessionId, b.sessionId].sort())
})

test('updates are forwarded with their session id', async () => {
  const { sessionId } = await manager.newSession('C:\\w')
  manager.send(sessionId, 'replay')
  await waitFor(() => turnEnds().length === 1)
  expect(
    events.filter((e) => e.type === 'update' && e.sessionId === sessionId).length
  ).toBeGreaterThan(10)
})

test('with a catalog: list is filtered through it and new sessions are recorded as ours', async () => {
  const recorded: string[] = []
  const m2 = new SessionManager({
    acp,
    bridge,
    queue,
    nodeExecPath: process.execPath,
    mcpScriptPath: MCP_SCRIPT,
    catalog: {
      list: (raw) => raw.map((s) => ({ ...s, source: 'desktop' as const, inProject: true })),
      recordOwn: (id) => recorded.push(id)
    }
  })
  expect(await m2.listSessions()).toEqual([
    { sessionId: 's-old', title: 'Old one', cwd: 'C:\\w', source: 'desktop', inProject: true }
  ])
  const { sessionId } = await m2.newSession('C:\\w')
  expect(recorded).toEqual([sessionId])
  m2.dispose()
})

test('two loads of the same session at once share one session/load', async () => {
  const [a, b] = await Promise.all([
    manager.loadSession('s-old', 'C:\\w'),
    manager.loadSession('s-old', 'C:\\w')
  ])
  expect(a.sessionId).toBe('s-old')
  expect(b.sessionId).toBe('s-old')
  expect(logged().filter((m) => m.method === 'session/load')).toHaveLength(1)
})

test('loadSession emits the restored queue for that session', async () => {
  queue.enqueue('s-old', 'left over')
  await manager.loadSession('s-old', 'C:\\w')
  expect(events).toContainEqual(
    expect.objectContaining({
      type: 'queue',
      sessionId: 's-old',
      items: [expect.objectContaining({ text: 'left over' })]
    })
  )
})

test('queueOp edit / move / remove emit queue events', async () => {
  const { sessionId } = await manager.newSession('C:\\w')
  manager.send(sessionId, 'hang')
  await waitFor(() => logged().some((m) => m.method === 'session/prompt'))
  manager.send(sessionId, 'a')
  manager.send(sessionId, 'b')
  const [a, b] = manager.queueList(sessionId)
  manager.queueOp({ kind: 'move', id: b.id, toIndex: 0 })
  manager.queueOp({ kind: 'edit', id: a.id, text: 'A' })
  expect(manager.queueList(sessionId).map((q) => q.text)).toEqual(['b', 'A'])
  manager.queueOp({ kind: 'remove', id: b.id })
  expect(events.filter((e) => e.type === 'queue').at(-1)).toMatchObject({
    items: [expect.objectContaining({ text: 'A' })]
  })
  manager.cancel(sessionId)
  await waitFor(() => turnEnds().length === 1)
})

// ---- final review fixes ----

test('C1: reloading a session that is mid-turn is refused and the turn stays controllable', async () => {
  const { sessionId } = await manager.newSession('C:\\w')
  manager.send(sessionId, 'needs-permission')
  const card = await waitFor(
    () => hostEvents('permission')[0] as Extract<HostEvent, { kind: 'permission' }>
  )
  await expect(manager.loadSession(sessionId, 'C:\\w')).rejects.toThrow(/busy/i)
  expect(manager.send(sessionId, 'later')).toBe('queued')
  manager.resolvePermission(sessionId, card.requestKey, 'allow', false)
  await waitFor(() => turnEnds().length >= 1)
  expect(turnEnds()[0].result.stopReason).toBe('end_turn')
})

test('C1: a failed reload keeps the old agyhost registration working', async () => {
  const { sessionId } = await manager.newSession('C:\\w')
  await expect(manager.loadSession(sessionId, 'C:\\fail')).rejects.toThrow('load failed')
  manager.send(sessionId, 'call-agyhost')
  await waitFor(() => turnEnds().length === 1)
  expect(hostEvents('plan')).toHaveLength(1)
  expect(hostEvents('wrapup')).toHaveLength(1)
})

test('I1: after agy exits, send queues the text instead of starting a doomed turn', async () => {
  const { sessionId } = await manager.newSession('C:\\w')
  ;(acp as any).child.kill()
  await waitFor(() => hostEvents('agent_exit').length === 1)
  expect(manager.send(sessionId, 'keep this')).toBe('queued')
  expect(hostEvents('turn_start')).toHaveLength(0)
  expect(manager.queueList(sessionId).map((q) => q.text)).toEqual(['keep this'])
})

test('I2: dispose unregisters every session from the bridge and stops emitting', async () => {
  const a = await manager.newSession('C:\\w')
  await manager.newSession('C:\\w')
  const spy = vi.spyOn(bridge, 'unregisterSession')
  manager.dispose()
  expect(spy).toHaveBeenCalledTimes(2)
  const before = events.length
  ;(acp as any).child.kill()
  await new Promise((r) => setTimeout(r, 200))
  expect(events.length).toBe(before)
  expect(() => manager.send(a.sessionId, 'x')).toThrow()
})

test('tray stop is bound to one turn, including while the next one is running', async () => {
  const { sessionId } = await manager.newSession('C:/w')
  expect(manager.runningTurns()).toEqual([])
  manager.send(sessionId, 'hang')
  const first = manager.runningTurns()[0]
  expect(first.sessionId).toBe(sessionId)
  first.stop()
  expect(manager.runningTurns()[0].cancelRequested).toBe(true)
  first.stop()
  await waitFor(() => turnEnds().length === 1)
  expect(manager.runningTurns()).toEqual([])
  manager.send(sessionId, 'hang')
  first.stop()
  expect(manager.runningTurns()[0].cancelRequested).toBe(false)
  manager.runningTurns()[0].stop()
  await waitFor(() => turnEnds().length === 2)
  expect(logged().filter((m) => m.method === 'session/cancel')).toHaveLength(2)
})

test('stop retries a missed cancellation without touching the next turn', async () => {
  const { sessionId } = await manager.newSession('C:/w')
  const cancel = vi.spyOn(acp, 'cancel').mockImplementationOnce(() => {})
  manager.send(sessionId, 'hang')
  manager.runningTurns()[0].stop()
  await waitFor(() => turnEnds().length === 1)
  expect(cancel).toHaveBeenCalledTimes(2)
  expect(turnEnds()[0].result.stopReason).toBe('cancelled')
  manager.send(sessionId, 'hang')
  await new Promise((resolve) => setTimeout(resolve, 1300))
  expect(cancel).toHaveBeenCalledTimes(2)
  expect(manager.runningTurns()[0].cancelRequested).toBe(false)
  manager.cancel(sessionId)
  await waitFor(() => turnEnds().length === 2)
})

test('isIdle reflects loaded sessions, running turns, and pending prompts', async () => {
  expect(manager.isIdle()).toBe(true)
  const { sessionId } = await manager.newSession('C:\\w')
  expect(manager.isIdle()).toBe(false)

  manager.send(sessionId, 'needs-permission')
  const card = await waitFor(
    () => hostEvents('permission')[0] as Extract<HostEvent, { kind: 'permission' }>
  )
  expect(manager.isIdle()).toBe(false)

  manager.resolvePermission(sessionId, card.requestKey, 'allow', false)
  await waitFor(() => turnEnds().length === 1)
  expect(manager.isIdle()).toBe(false)

  manager.dispose()
  expect(manager.isIdle()).toBe(true)
})

test('first turn on a forked branch sending /usage includes fork preamble so it is not treated as a direct /usage command', async () => {
  const cwd = 'C:\\w'
  const { sessionId: parent } = await manager.newSession(cwd)
  const prompt = vi.spyOn(acp, 'prompt').mockImplementation(async (id, text) => {
    acp.emit('update', id, {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: 'Reply to ' + String(text).slice(-6) }
    })
    return { stopReason: 'end_turn' }
  })
  manager.send(parent, 'Question 1')
  await waitFor(() => turnEnds().length === 1)
  const branch = await manager.forkSession(parent, 1, 'Usage Fork')
  manager.send(branch.init.sessionId, '/usage')
  await waitFor(() => turnEnds().length === 2)
  expect(String(prompt.mock.calls[1][1])).not.toBe('/usage')
  expect(turnEnds()[1]).not.toHaveProperty('skipQuotaRefresh')
  expect(turnEnds()[1]).not.toHaveProperty('usageCommandText')
})

test('post-turn wakeups and idle permission requests (even after cancel) emit wakeup cues and allow approval without corrupting running state', async () => {
  const { sessionId } = await manager.newSession('C:\\w')
  manager.send(sessionId, 'hang')
  await waitFor(() => manager.isRunning(sessionId))
  manager.cancel(sessionId)
  await waitFor(() => turnEnds().length === 1)
  expect(manager.isRunning(sessionId)).toBe(false)

  // Idle session/update chunks emit wakeup once and mark each update with wakeup: true.
  acp.emit('update', sessionId, {
    sessionUpdate: 'agent_message_chunk',
    content: { type: 'text', text: 'Background task finished.' }
  })
  acp.emit('update', sessionId, {
    sessionUpdate: 'tool_call',
    toolCallId: 'bg-tool',
    name: 'run_command',
    kind: 'execute',
    status: 'in_progress',
    title: 'cargo test'
  })
  expect(manager.isRunning(sessionId)).toBe(false)
  expect(hostEvents('wakeup')).toHaveLength(1)
  const wakeupUpdates = events.filter((e) => e.type === 'update' && e.wakeup === true)
  expect(wakeupUpdates).toHaveLength(2)

  // Idle permission request arriving after a previously cancelled turn is NOT auto-cancelled.
  const handler = (
    acp as unknown as {
      permissionHandler: (
        p: unknown
      ) => Promise<{ outcome: { outcome: string; optionId?: string } }>
    }
  ).permissionHandler
  const outcomePromise = handler({
    sessionId,
    toolCall: { toolCallId: 'bg-perm', name: 'run_command', args: { CommandLine: 'cargo test' } },
    options: [
      { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
      { optionId: 'deny', name: 'Deny', kind: 'reject_once' }
    ]
  })
  const card = await waitFor(
    () =>
      hostEvents('permission').find(
        (ev) => 'params' in ev && ev.params.toolCall.toolCallId === 'bg-perm'
      ) as Extract<HostEvent, { kind: 'permission' }> | undefined
  )
  expect(card.wakeup).toBe(true)
  expect(manager.isRunning(sessionId)).toBe(false)
  await expect(manager.loadSession(sessionId, 'C:\\w')).rejects.toThrow('Session is busy')
  manager.resolvePermission(sessionId, card.requestKey, 'allow', false)
  expect(await outcomePromise).toEqual({ outcome: { outcome: 'selected', optionId: 'allow' } })
  expect(hostEvents('permission_resolved')).toContainEqual({
    kind: 'permission_resolved',
    requestKey: card.requestKey,
    resolution: 'allowed'
  })
  expect(manager.isRunning(sessionId)).toBe(false)
})

test('resumeSession attaches via session/resume without calling session/load and deduplicates concurrent calls', async () => {
  const [a, b] = await Promise.all([
    manager.resumeSession('s-old', 'C:\\w'),
    manager.resumeSession('s-old', 'C:\\w')
  ])
  expect(a.sessionId).toBe('s-old')
  expect(b.sessionId).toBe('s-old')
  expect(logged().filter((m) => m.method === 'session/resume')).toHaveLength(1)
  expect(logged().filter((m) => m.method === 'session/load')).toHaveLength(0)
  expect(manager.isLoaded('s-old')).toBe(true)
})

test('resumeSession rejects when session/resume fails without falling back to session/load', async () => {
  await expect(manager.resumeSession('missing-session', 'C:\\w')).rejects.toThrow(/not found/i)
  expect(logged().filter((m) => m.method === 'session/load')).toHaveLength(0)
  expect(manager.isLoaded('missing-session')).toBe(false)
})

describe('worker Session not found recovery (#43)', () => {
  test('auto-reloads once and resends identical text and attachments when prompt fails before any update', async () => {
    const cwd = 'C:\\w'
    const { sessionId } = await manager.newSession(cwd)
    const file = join(forkDir, '..', 'note.txt')
    writeFileSync(file, 'hello attachment', 'utf8')
    const attachments: Attachment[] = [
      { path: file, name: 'note.txt', mime: 'text/plain', size: 16 }
    ]
    const unregister = vi.spyOn(bridge, 'unregisterSession')
    const load = vi.spyOn(acp, 'loadSession').mockResolvedValue({
      sessionId,
      configOptions: []
    })
    const prompt = vi
      .spyOn(acp, 'prompt')
      .mockRejectedValueOnce(new RpcError(`Session not found: ${sessionId}`, -32603))
      .mockResolvedValueOnce({ stopReason: 'end_turn' })

    expect(manager.send(sessionId, 'please check', attachments)).toBe('sent')
    await waitFor(() => turnEnds().length === 1)

    expect(load).toHaveBeenCalledTimes(1)
    expect(load).toHaveBeenCalledWith(sessionId, cwd, expect.any(Array), expect.any(String))
    expect(unregister).toHaveBeenCalledTimes(1)
    expect(prompt).toHaveBeenCalledTimes(2)
    expect(prompt.mock.calls[1][1]).toEqual(prompt.mock.calls[0][1])
    expect(hostEvents('turn_error')).toEqual([])
    expect(hostEvents('reload')).toEqual([
      { kind: 'reload', phase: 'start' },
      { kind: 'reload', phase: 'done', configOptions: [] }
    ])
    expect(hostEvents('notice')).toContainEqual({ kind: 'notice', text: 'WORKER_RECOVERED' })
  })

  test('when recovery loadSession fails, emits one turn_error with silent reload/failed and restores queued prompt to head', async () => {
    const cwd = 'C:\\w'
    const { sessionId } = await manager.newSession(cwd)
    const file = join(forkDir, '..', 'queued.txt')
    writeFileSync(file, 'q', 'utf8')
    const attachments: Attachment[] = [
      { path: file, name: 'queued.txt', mime: 'text/plain', size: 1 }
    ]
    const first = queue.enqueue(sessionId, 'first queued', attachments)
    queue.enqueue(sessionId, 'second queued')
    vi.spyOn(acp, 'loadSession').mockRejectedValueOnce(new Error('load boom'))
    vi.spyOn(acp, 'prompt').mockRejectedValueOnce(
      new RpcError(`Session not found: ${sessionId}`, -32603)
    )

    manager.sendNow(sessionId, first.id)
    await waitFor(() => hostEvents('turn_error').length === 1)

    expect(hostEvents('turn_error')).toEqual([{ kind: 'turn_error', message: 'load boom' }])
    expect(hostEvents('reload')).toEqual([
      { kind: 'reload', phase: 'start' },
      { kind: 'reload', phase: 'failed', message: 'load boom', silent: true }
    ])
    expect(manager.queueList(sessionId).map((q) => q.text)).toEqual([
      'first queued',
      'second queued'
    ])
    expect(manager.queueList(sessionId)[0].attachments).toEqual(attachments)
  })

  test('when the retried prompt also fails with Session not found, stops after one retry, emits one turn_error, and restores queued prompt to head', async () => {
    const cwd = 'C:\\w'
    const { sessionId } = await manager.newSession(cwd)
    const first = queue.enqueue(sessionId, 'retry me')
    queue.enqueue(sessionId, 'after me')
    const load = vi.spyOn(acp, 'loadSession').mockResolvedValue({ sessionId, configOptions: [] })
    const err = new RpcError(`Session not found: ${sessionId}`, -32603)
    const prompt = vi.spyOn(acp, 'prompt').mockRejectedValueOnce(err).mockRejectedValueOnce(err)

    manager.sendNow(sessionId, first.id)
    await waitFor(() => hostEvents('turn_error').length === 1)

    expect(load).toHaveBeenCalledTimes(1)
    expect(prompt).toHaveBeenCalledTimes(2)
    expect(hostEvents('turn_error')).toEqual([
      { kind: 'turn_error', message: `Session not found: ${sessionId}` }
    ])
    expect(manager.queueList(sessionId).map((q) => q.text)).toEqual(['retry me', 'after me'])
  })

  test('when worker dies mid-turn after an update, does not resend, emits WORKER_LOST, and next send auto-reloads first', async () => {
    const cwd = 'C:\\w'
    const { sessionId } = await manager.newSession(cwd)
    const held = queue.enqueue(sessionId, 'held item')
    const unregister = vi.spyOn(bridge, 'unregisterSession')
    const load = vi.spyOn(acp, 'loadSession').mockResolvedValue({ sessionId, configOptions: [] })
    let resolveFollowUp!: (r: { stopReason: 'end_turn' }) => void
    const prompt = vi
      .spyOn(acp, 'prompt')
      .mockImplementationOnce(async (id) => {
        acp.emit('update', id, {
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: 'partial' }
        })
        throw new RpcError(`Session not found: ${id}`, -32603)
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFollowUp = resolve
          })
      )
      .mockResolvedValue({ stopReason: 'end_turn' })

    expect(manager.send(sessionId, 'mid-turn')).toBe('sent')
    await waitFor(() => hostEvents('turn_error').length === 1)

    expect(load).not.toHaveBeenCalled()
    expect(prompt).toHaveBeenCalledTimes(1)
    expect(unregister).toHaveBeenCalledTimes(1)
    expect(hostEvents('turn_error')).toEqual([{ kind: 'turn_error', message: 'WORKER_LOST' }])

    // Next user message reloads before prompting and runs ahead of any previously held queue item.
    const nextFile = join(forkDir, '..', 'next.txt')
    writeFileSync(nextFile, 'next', 'utf8')
    const attachments: Attachment[] = [
      { path: nextFile, name: 'next.txt', mime: 'text/plain', size: 4 }
    ]
    expect(manager.send(sessionId, 'follow up', attachments)).toBe('queued')
    await waitFor(() => prompt.mock.calls.length === 2)

    expect(load).toHaveBeenCalledTimes(1)
    expect(prompt.mock.calls[1][1]).toEqual(
      expect.arrayContaining([expect.objectContaining({ type: 'text', text: 'follow up' })])
    )
    expect(manager.queueList(sessionId).map((q) => q.id)).toEqual([held.id])
    resolveFollowUp({ stopReason: 'end_turn' })
    await waitFor(() => turnEnds().length >= 1)
    expect(turnEnds()[0].result.stopReason).toBe('end_turn')
  })

  test('when auto-reload on next send fails after worker loss, reports the load error instead of MCP_CLOSED', async () => {
    const { sessionId } = await manager.newSession('C:\\w')
    vi.spyOn(acp, 'prompt').mockImplementationOnce(async (id) => {
      acp.emit('update', id, {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: 'partial' }
      })
      throw new RpcError(`Session not found: ${id}`, -32603)
    })
    manager.send(sessionId, 'mid-turn')
    await waitFor(() => hostEvents('turn_error').length === 1)

    vi.spyOn(acp, 'loadSession').mockRejectedValueOnce(new Error('load unavailable'))
    expect(manager.send(sessionId, 'retry after loss')).toBe('queued')
    await waitFor(() =>
      hostEvents('reload').some((e) => e.kind === 'reload' && e.phase === 'failed')
    )
    expect(hostEvents('reload').at(-1)).toEqual({
      kind: 'reload',
      phase: 'failed',
      message: 'load unavailable'
    })
    expect(manager.queueList(sessionId).map((q) => q.text)).toEqual(['retry after loss'])
  })

  test('does not auto-recover on belongs-to-another-app or mismatched sessionId errors', async () => {
    const { sessionId } = await manager.newSession('C:\\w')
    const load = vi.spyOn(acp, 'loadSession')
    const anotherApp = `Session not found: ${sessionId} belongs to another app (app data dir "other") and cannot be loaded or resumed here`
    const mismatch = 'Session not found: 00000000-0000-0000-0000-000000000000'
    vi.spyOn(acp, 'prompt')
      .mockRejectedValueOnce(new RpcError(anotherApp, -32603))
      .mockRejectedValueOnce(new RpcError(mismatch, -32603))

    manager.send(sessionId, 'first')
    await waitFor(() => hostEvents('turn_error').length === 1)
    manager.send(sessionId, 'second')
    await waitFor(() => hostEvents('turn_error').length === 2)

    expect(load).not.toHaveBeenCalled()
    expect(hostEvents('turn_error')).toEqual([
      { kind: 'turn_error', message: anotherApp },
      { kind: 'turn_error', message: mismatch }
    ])
  })

  test('doAttachSession treats worker Session not found on closeSession as already closed and completes resume reload', async () => {
    const cwd = 'C:\\w'
    const { sessionId } = await manager.newSession(cwd)
    const unregister = vi.spyOn(bridge, 'unregisterSession')
    const close = vi
      .spyOn(acp, 'closeSession')
      .mockRejectedValueOnce(new RpcError(`Session not found: ${sessionId}`, -32603))
    const resume = vi
      .spyOn(acp, 'resumeSession')
      .mockResolvedValue({ sessionId, configOptions: [] })
    const load = vi.spyOn(acp, 'loadSession').mockResolvedValue({ sessionId, configOptions: [] })

    await expect(manager.refreshExtensions(sessionId)).resolves.toBe('reloaded')
    expect(close).toHaveBeenCalledTimes(1)
    expect(unregister).toHaveBeenCalledTimes(1)
    expect(resume).toHaveBeenCalledTimes(1)
    expect(load).not.toHaveBeenCalled()
    expect(hostEvents('reload')).toEqual([
      { kind: 'reload', phase: 'start', mode: 'resume' },
      { kind: 'reload', phase: 'done', configOptions: [] }
    ])

    // Non-matching closeSession errors still abort the reload.
    close.mockRejectedValueOnce(
      new RpcError(
        `Session not found: ${sessionId} belongs to another app (app data dir "other") and cannot be loaded or resumed here`,
        -32603
      )
    )
    await expect(manager.refreshExtensions(sessionId)).rejects.toThrow(/belongs to another app/)
    expect(resume).toHaveBeenCalledTimes(1)
    expect(load).not.toHaveBeenCalled()
  })

  test('setConfig reloads once and retries setConfigOption once on worker Session not found, without looping', async () => {
    const cwd = 'C:\\w'
    const { sessionId } = await manager.newSession(cwd)
    const updated = [
      {
        id: 'mode',
        name: 'Mode',
        currentValue: 'plan',
        options: [
          { value: 'default', name: 'Default' },
          { value: 'plan', name: 'Plan' }
        ]
      }
    ]
    const load = vi.spyOn(acp, 'loadSession').mockResolvedValue({ sessionId, configOptions: [] })
    const setOpt = vi
      .spyOn(acp, 'setConfigOption')
      .mockRejectedValueOnce(new RpcError(`Session not found: ${sessionId}`, -32603))
      .mockResolvedValueOnce(updated)

    await expect(manager.setConfig(sessionId, 'mode', 'plan')).resolves.toEqual(updated)
    expect(load).toHaveBeenCalledTimes(1)
    expect(setOpt).toHaveBeenCalledTimes(2)
    expect(hostEvents('reload')).toEqual([
      { kind: 'reload', phase: 'start' },
      { kind: 'reload', phase: 'done', configOptions: [] }
    ])
    expect(hostEvents('notice')).toContainEqual({ kind: 'notice', text: 'WORKER_RECOVERED' })

    // Second failure also with Session not found stops after one reload + one retry.
    const err = new RpcError(`Session not found: ${sessionId}`, -32603)
    setOpt.mockRejectedValueOnce(err).mockRejectedValueOnce(err)
    await expect(manager.setConfig(sessionId, 'mode', 'default')).rejects.toThrow(
      `Session not found: ${sessionId}`
    )
    expect(load).toHaveBeenCalledTimes(2)
    expect(setOpt).toHaveBeenCalledTimes(4)

    // Non-matching error does not reload.
    const anotherApp = `Session not found: ${sessionId} belongs to another app (app data dir "other") and cannot be loaded or resumed here`
    setOpt.mockRejectedValueOnce(new RpcError(anotherApp, -32603))
    await expect(manager.setConfig(sessionId, 'mode', 'default')).rejects.toThrow(anotherApp)
    expect(load).toHaveBeenCalledTimes(2)
  })

  test('reapplyConfig reloads directly once without deadlocking and retries setConfigOption once', async () => {
    manager.dispose()
    const saved: Record<string, string> = { model: 'pro', mode: 'plan' }
    const modelOpt = {
      id: 'model',
      name: 'Model',
      currentValue: 'flash',
      options: [
        { value: 'flash', name: 'Flash' },
        { value: 'pro', name: 'Pro' }
      ]
    }
    const modeOpt = {
      id: 'mode',
      name: 'Mode',
      currentValue: 'default',
      options: [
        { value: 'default', name: 'Default' },
        { value: 'plan', name: 'Plan' }
      ]
    }
    const m2 = new SessionManager({
      acp,
      bridge,
      queue,
      nodeExecPath: process.execPath,
      mcpScriptPath: MCP_SCRIPT,
      configStore: { get: () => saved, set: () => {} }
    })
    m2.on('event', (e: ManagerEvent) => events.push(e))
    try {
      const load = vi.spyOn(acp, 'loadSession').mockResolvedValue({
        sessionId: 's-reapply',
        configOptions: [modelOpt, modeOpt]
      })
      const setOpt = vi
        .spyOn(acp, 'setConfigOption')
        .mockRejectedValueOnce(new RpcError('Session not found: s-reapply', -32603))
        .mockResolvedValueOnce([{ ...modelOpt, currentValue: 'pro' }, modeOpt])
        .mockRejectedValueOnce(new RpcError('Session not found: s-reapply', -32603))

      const init = await m2.loadSession('s-reapply', 'C:\\w')
      expect(load).toHaveBeenCalledTimes(2)
      expect(setOpt).toHaveBeenCalledTimes(3)
      expect(init.configOptions.find((o) => o.id === 'model')?.currentValue).toBe('pro')
      expect(init.configOptions.find((o) => o.id === 'mode')?.currentValue).toBe('default')
      expect(hostEvents('notice')).toContainEqual({ kind: 'notice', text: 'WORKER_RECOVERED' })
      expect(hostEvents('reload')).toEqual([
        { kind: 'reload', phase: 'start' },
        {
          kind: 'reload',
          phase: 'done',
          configOptions: [{ ...modelOpt, currentValue: 'pro' }, modeOpt]
        }
      ])
    } finally {
      m2.dispose()
    }
  })
})

test('closeSession releases worker state via session/close and unregisters bridge without deleting the conversation', async () => {
  const { sessionId } = await manager.newSession('C:\\w')
  expect(manager.loadedIds()).toEqual([sessionId])
  expect(manager.isLoaded(sessionId)).toBe(true)

  const closeSpy = vi.spyOn(acp, 'closeSession')
  const unregisterSpy = vi.spyOn(bridge, 'unregisterSession')
  await manager.closeSession(sessionId)

  expect(closeSpy).toHaveBeenCalledWith(sessionId)
  expect(unregisterSpy).toHaveBeenCalledTimes(1)
  expect(manager.loadedIds()).toEqual([])
  expect(manager.isLoaded(sessionId)).toBe(false)
  expect(manager.isIdle()).toBe(true)
  expect(
    logged().some(
      (entry) => entry.method === 'session/close' && entry.params?.sessionId === sessionId
    )
  ).toBe(true)

  // Calling closeSession again for an unloaded id is a safe no-op.
  await manager.closeSession(sessionId)
  expect(closeSpy).toHaveBeenCalledTimes(1)
})

test('setConfig worker recovery rethrows original error when neither load nor resume is supported', async () => {
  const { sessionId } = await manager.newSession('C:\\w')
  Object.defineProperty(acp, 'canLoadSession', { get: () => false, configurable: true })
  Object.defineProperty(acp, 'canResumeSession', { get: () => false, configurable: true })
  vi.spyOn(acp, 'setConfigOption').mockRejectedValueOnce(
    new RpcError(`Session not found: ${sessionId}`, -32603)
  )
  await expect(manager.setConfig(sessionId, 'model', 'gemini-x')).rejects.toThrow(
    `Session not found: ${sessionId}`
  )
})

test('cancel during recoverTurn prevents auto-resend and does not emit duplicate reload start', async () => {
  const loadCalls: string[] = []
  const onLoadStart = vi.fn((id: string) => loadCalls.push(`start:${id}`))
  const onLoadEnd = vi.fn((id: string) => loadCalls.push(`end:${id}`))
  manager.dispose()
  manager = new SessionManager({
    acp,
    bridge,
    queue,
    onLoadStart,
    onLoadEnd,
    nodeExecPath: process.execPath,
    mcpScriptPath: MCP_SCRIPT
  })
  manager.on('event', (e: ManagerEvent) => events.push(e))

  const { sessionId } = await manager.newSession('C:\\w')
  const origLoad = acp.loadSession.bind(acp)
  let releaseLoad!: () => void
  const loadGate = new Promise<void>((r) => {
    releaseLoad = r
  })
  vi.spyOn(acp, 'prompt').mockRejectedValueOnce(
    new RpcError(`Session not found: ${sessionId}`, -32603)
  )
  vi.spyOn(acp, 'loadSession').mockImplementationOnce(async (...args) => {
    await loadGate
    return origLoad(...args)
  })
  const promptAfter = vi.spyOn(acp, 'prompt')

  manager.send(sessionId, 'first attempt')
  await waitFor(() => hostEvents('reload').some((e) => e.phase === 'start'))
  manager.cancel(sessionId)
  releaseLoad()
  await waitFor(() => hostEvents('reload').some((e) => e.phase === 'done'))
  await new Promise((r) => setTimeout(r, 30))

  // Should NOT have auto-resent after cancel during recovery load.
  expect(promptAfter).toHaveBeenCalledTimes(1)
  expect(loadCalls).toEqual([`start:${sessionId}`, `end:${sessionId}`])
})

test('second independent background wakeup after quiet gap emits another wakeup cue', async () => {
  const { sessionId } = await manager.newSession('C:\\w')
  manager.send(sessionId, 'ok')
  await waitFor(() => hostEvents('turn_end').length === 1)

  const realNow = Date.now
  let fakeNow = realNow()
  const spy = vi.spyOn(Date, 'now').mockImplementation(() => fakeNow)
  try {
    acp.emit('update', sessionId, {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: 'first burst' }
    })
    acp.emit('update', sessionId, {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: ' same burst' }
    })
    expect(hostEvents('wakeup')).toHaveLength(1)

    fakeNow += 6_000
    acp.emit('update', sessionId, {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: 'second burst' }
    })
    expect(hostEvents('wakeup')).toHaveLength(2)
  } finally {
    spy.mockRestore()
  }
})
