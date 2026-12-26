import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { AcpClient } from '../../src/main/agy/acp-client'
import { HostBridgeServer } from '../../src/main/bridge/bridge-server'
import { PromptQueue } from '../../src/main/queue'
import { SessionForks } from '../../src/main/session-forks'
import { WORK_TOOLS, WorkService } from '../../src/main/work-service'
import type { GitService } from '../../src/main/git/git-service'
import { SessionManager, type ManagerEvent } from '../../src/main/session-manager'
import type { HostEvent } from '../../src/shared/types'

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
