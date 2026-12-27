import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FeatureService } from '../../src/main/plugins/feature-service'
import { PluginHost } from '../../src/main/plugins/plugin-host'
import { SessionFeatureStore } from '../../src/main/plugins/session-features'
import { SessionForks } from '../../src/main/session-forks'
import { PromptQueue } from '../../src/main/queue'
import { SessionManager, formatAskAnswers, type ManagerEvent } from '../../src/main/session-manager'
import { applyHostEvent, emptyView } from '../../src/shared/transcript'
import { fakeMain, resetFakeCalls } from '../fixtures/plugins/fake.main'
import type {
  AskQuestion,
  HostEvent,
  McpServerSpec,
  PromptResult,
  SessionInit
} from '../../src/shared/types'

// Switching a plugin feature reloads the session: at once when idle, otherwise after the
// turn ends and before the queue continues. The fake agy below lets each test decide when
// session/prompt and session/load finish.

interface Pending<T> {
  sessionId: string
  text: string
  resolve: (v: T) => void
  reject: (e: Error) => void
}

const CONFIG = [
  { id: 'model', name: 'Model', currentValue: 'a', options: [{ value: 'a', name: 'A' }] }
]

const dirs: string[] = []
let acp: EventEmitter & Record<string, any>
let store: SessionFeatureStore
let queue: PromptQueue
let manager: SessionManager
let events: ManagerEvent[]
/** 'prompt:<text>' / 'load' in call order. */
let calls: string[]
let newCalls: { servers: McpServerSpec[]; prompt: string }[]
let loadCalls: Pending<SessionInit>[]
let promptCalls: Pending<PromptResult>[]
/** When true, session/load resolves by itself; otherwise the test settles `loadCalls`. */
let autoLoad: boolean
/** When set, the next auto-resolved session/load rejects with this message. */
let failNextLoad: string | null

async function setup(askWaitMs?: number): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'feature-reload-'))
  dirs.push(dir)
  resetFakeCalls()
  const host = new PluginHost({
    plugins: [fakeMain],
    dataDir: join(dir, 'plugins'),
    isEnabled: () => true,
    broadcast: () => {},
    send: async () => 'sent',
    appWindow: () => null,
    sessionCwd: () => null
  })
  await host.start()
  store = new SessionFeatureStore(join(dir, 'session-features.json'))
  const service = new FeatureService({ host, store })
  queue = new PromptQueue(join(dir, 'queue.json'))
  queue.load()
  events = []
  calls = []
  newCalls = []
  loadCalls = []
  promptCalls = []
  autoLoad = true
  failNextLoad = null
  acp = Object.assign(new EventEmitter(), {
    onPermissionRequest: () => {},
    newSession: async (_cwd: string, servers: McpServerSpec[], prompt: string) => {
      newCalls.push({ servers, prompt })
      return { sessionId: 's1', configOptions: [] }
    },
    loadSession: (sessionId: string, _cwd: string, _servers: McpServerSpec[], prompt: string) => {
      calls.push('load')
      return new Promise<SessionInit>((resolve, reject) => {
        loadCalls.push({ sessionId, text: prompt, resolve, reject })
        if (!autoLoad) return
        if (failNextLoad) {
          const message = failNextLoad
          failNextLoad = null
          reject(new Error(message))
        } else resolve({ sessionId, configOptions: CONFIG } as SessionInit)
      })
    },
    prompt: (sessionId: string, text: string) => {
      calls.push(`prompt:${text}`)
      return new Promise<PromptResult>((resolve, reject) =>
        promptCalls.push({ sessionId, text, resolve, reject })
      )
    },
    cancel: () => {}
  })
  let keys = 0
  manager = new SessionManager({
    acp: acp as never,
    bridge: {
      url: 'http://127.0.0.1:1',
      registerSession: () => ({ hostKey: `k${++keys}`, token: 't' }),
      unregisterSession: () => {}
    } as never,
    queue,
    forks: new SessionForks(join(dir, 'forks')),
    nodeExecPath: 'node',
    mcpScriptPath: 'agyhost-mcp.mjs',
    plugins: service,
    ...(askWaitMs !== undefined ? { askWaitMs } : {})
  })
  manager.on('event', (e: ManagerEvent) => events.push(e))
}

afterEach(() => {
  manager?.dispose()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

const hostEvents = (kind?: HostEvent['kind']): HostEvent[] =>
  events.flatMap((e) => (e.type === 'host' && (!kind || e.event.kind === kind) ? [e.event] : []))
const reloadPhases = (): string[] =>
  (hostEvents('reload') as Extract<HostEvent, { kind: 'reload' }>[]).map((e) => e.phase)
/** Host event kinds in order, reload events as `reload/<phase>`. */
const timeline = (): string[] =>
  hostEvents().map((e) => (e.kind === 'reload' ? `reload/${e.phase}` : e.kind))
const flush = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r))
}
const endTurn = (stopReason: PromptResult['stopReason'] = 'end_turn'): void =>
  promptCalls.at(-1)!.resolve({ stopReason })

/** A fresh session with the feature off; then the user switches it on (stored first, as Task 5 does). */
async function sessionThenSwitchOn(): Promise<string> {
  const { sessionId } = await manager.newSession('C:/p')
  expect(store.get(sessionId)).toEqual({ 'fake.note': false })
  store.set(sessionId, { 'fake.note': true })
  return sessionId
}

describe('reloading a session when its features change', () => {
  test('idle session reloads at once', async () => {
    await setup()
    const sid = await sessionThenSwitchOn()
    await expect(manager.reloadSession(sid)).resolves.toBe('reloaded')
    expect(reloadPhases()).toEqual(['start', 'done'])
    expect(hostEvents('reload').at(-1)).toEqual({
      kind: 'reload',
      phase: 'done',
      configOptions: CONFIG
    })
    expect(loadCalls).toHaveLength(1)
    expect(loadCalls[0].text).toContain('FAKE_NOTE_PROMPT')
    expect(manager.loadedIds()).toEqual([sid])
  })

  test('running session defers until the turn ends', async () => {
    await setup()
    const sid = await sessionThenSwitchOn()
    expect(manager.send(sid, 'a')).toBe('sent')
    await expect(manager.reloadSession(sid)).resolves.toBe('deferred')
    await flush()
    expect(loadCalls).toHaveLength(0)
    expect(reloadPhases()).toEqual([])
    endTurn()
    await flush()
    expect(loadCalls).toHaveLength(1)
    expect(loadCalls[0].text).toContain('FAKE_NOTE_PROMPT')
    expect(timeline().slice(-3)).toEqual(['turn_end', 'reload/start', 'reload/done'])
  })

  test('pending reload runs before the queue continues', async () => {
    await setup()
    const sid = await sessionThenSwitchOn()
    manager.send(sid, 'a')
    expect(manager.send(sid, 'b')).toBe('queued')
    await expect(manager.reloadSession(sid)).resolves.toBe('deferred')
    endTurn()
    await flush()
    expect(calls).toEqual(['prompt:a', 'load', 'prompt:b'])
    expect(loadCalls[0].text).toContain('FAKE_NOTE_PROMPT')
    expect(timeline()).toEqual([
      'turn_start',
      'turn_end',
      'reload/start',
      'reload/done',
      'turn_start'
    ])
    expect(manager.isRunning(sid)).toBe(true)
    expect(queue.list(sid)).toEqual([])
  })

  test('cancelled turn reloads but does not continue the queue', async () => {
    await setup()
    const sid = await sessionThenSwitchOn()
    manager.send(sid, 'a')
    manager.send(sid, 'b')
    await manager.reloadSession(sid)
    manager.cancel(sid)
    endTurn('cancelled')
    await flush()
    expect(calls).toEqual(['prompt:a', 'load'])
    expect(reloadPhases()).toEqual(['start', 'done'])
    expect(queue.list(sid).map((q) => q.text)).toEqual(['b'])
    expect(manager.isRunning(sid)).toBe(false)
  })

  test('Esc raced by a normal turn end still reloads without continuing', async () => {
    await setup()
    const sid = await sessionThenSwitchOn()
    manager.send(sid, 'a')
    manager.send(sid, 'b')
    await manager.reloadSession(sid)
    manager.cancel(sid)
    endTurn('end_turn')
    await flush()
    expect(calls).toEqual(['prompt:a', 'load'])
    expect(queue.list(sid).map((q) => q.text)).toEqual(['b'])
  })

  test('send-now still wins after a pending reload', async () => {
    await setup()
    const sid = await sessionThenSwitchOn()
    manager.send(sid, 'a')
    manager.send(sid, 'b')
    manager.send(sid, 'c')
    await manager.reloadSession(sid)
    const c = queue.list(sid).find((q) => q.text === 'c')!
    manager.sendNow(sid, c.id)
    endTurn('cancelled')
    await flush()
    expect(calls).toEqual(['prompt:a', 'load', 'prompt:c'])
    expect(queue.list(sid).map((q) => q.text)).toEqual(['b'])
  })

  test('send during reload is queued', async () => {
    await setup()
    const sid = await sessionThenSwitchOn()
    autoLoad = false
    const reloading = manager.reloadSession(sid)
    await flush()
    expect(loadCalls).toHaveLength(1)
    expect(manager.send(sid, 'b')).toBe('queued')
    expect(promptCalls).toHaveLength(0)
    loadCalls[0].resolve({ sessionId: sid, configOptions: CONFIG } as SessionInit)
    await expect(reloading).resolves.toBe('reloaded')
    await flush()
    expect(calls).toEqual(['load', 'prompt:b'])
    expect(queue.list(sid)).toEqual([])
  })

  test('reload keeps deferred asks answerable', async () => {
    await setup(20)
    const sid = await sessionThenSwitchOn()
    manager.send(sid, 'a')
    const hostKey = newCalls[0].servers[0].env.find((e) => e.name === 'AGY_HOST_SESSION_KEY')!.value
    const questions: AskQuestion[] = [{ question: 'Which?', options: [{ label: 'X' }] }]
    await expect(
      manager.handleBridgeCall(hostKey, 'ask_choices', { questions })
    ).resolves.toMatchObject({ deferred: true })
    const ask = hostEvents('ask')[0] as Extract<HostEvent, { kind: 'ask' }>
    endTurn()
    await flush()
    await expect(manager.reloadSession(sid)).resolves.toBe('reloaded')
    // The card comes back after the reload (the view was emptied at reload/start).
    const tail = hostEvents().slice(hostEvents().findIndex((e) => e.kind === 'reload') + 1)
    expect(tail).toEqual([
      { kind: 'reload', phase: 'done', configOptions: CONFIG },
      { kind: 'ask', askId: ask.askId, questions },
      { kind: 'ask_deferred', askId: ask.askId }
    ])
    const view = hostEvents().reduce(applyHostEvent, emptyView(sid))
    const cards = view.items.filter((i) => i.type === 'ask')
    expect(cards).toEqual([{ type: 'ask', id: ask.askId, questions, deferred: true }])
    manager.answerAsk(sid, ask.askId, { 'Which?': 'X' })
    await flush()
    expect(promptCalls.at(-1)!.text).toBe(formatAskAnswers(questions, { 'Which?': 'X' }))
  })

  test('an idle reload does not send a queue the user held', async () => {
    await setup()
    const sid = await sessionThenSwitchOn()
    manager.send(sid, 'a')
    manager.send(sid, 'b')
    manager.cancel(sid)
    endTurn('cancelled')
    await flush()
    await expect(manager.reloadSession(sid)).resolves.toBe('reloaded')
    await flush()
    expect(calls).toEqual(['prompt:a', 'load'])
    expect(queue.list(sid).map((q) => q.text)).toEqual(['b'])
  })

  test('a held queue stays held even when a message is sent during the reload', async () => {
    await setup()
    const sid = await sessionThenSwitchOn()
    manager.send(sid, 'a')
    manager.send(sid, 'b')
    manager.cancel(sid)
    endTurn('cancelled')
    await flush()
    autoLoad = false
    const reloading = manager.reloadSession(sid)
    await flush()
    manager.send(sid, 'c')
    loadCalls[0].resolve({ sessionId: sid, configOptions: CONFIG } as SessionInit)
    await expect(reloading).resolves.toBe('reloaded')
    await flush()
    expect(calls).toEqual(['prompt:a', 'load'])
    expect(queue.list(sid).map((q) => q.text)).toEqual(['b', 'c'])
  })

  test('failed reload reports and does not continue', async () => {
    await setup()
    const sid = await sessionThenSwitchOn()
    autoLoad = false
    const reloading = manager.reloadSession(sid)
    await flush()
    manager.send(sid, 'b')
    loadCalls[0].reject(new Error('load refused'))
    await expect(reloading).rejects.toThrow('load refused')
    await flush()
    expect(hostEvents('reload')).toEqual([
      { kind: 'reload', phase: 'start' },
      { kind: 'reload', phase: 'failed', message: 'load refused' }
    ])
    expect(promptCalls).toHaveLength(0)
    expect(queue.list(sid).map((q) => q.text)).toEqual(['b'])
  })
})

describe('reload edge cases', () => {
  test('a reload waits for an in-flight load and then loads again', async () => {
    await setup()
    store.set('old', { 'fake.note': false })
    autoLoad = false
    const first = manager.loadSession('old', 'C:/p')
    await flush()
    expect(loadCalls).toHaveLength(1)
    store.set('old', { 'fake.note': true })
    const reloading = manager.reloadSession('old')
    await flush()
    expect(loadCalls).toHaveLength(1) // not started while the first load runs
    loadCalls[0].resolve({ sessionId: 'old', configOptions: [] } as unknown as SessionInit)
    await first
    await flush()
    expect(loadCalls).toHaveLength(2)
    expect(loadCalls[0].text).not.toContain('FAKE_NOTE_PROMPT')
    expect(loadCalls[1].text).toContain('FAKE_NOTE_PROMPT')
    loadCalls[1].resolve({ sessionId: 'old', configOptions: CONFIG } as SessionInit)
    await expect(reloading).resolves.toBe('reloaded')
  })

  test('a failed reload restores the stored features to what agy has', async () => {
    await setup()
    const sid = await sessionThenSwitchOn()
    failNextLoad = 'load refused'
    await expect(manager.reloadSession(sid)).rejects.toThrow('load refused')
    expect(store.get(sid)).toEqual({ 'fake.note': false })
    // A later, unrelated load does not silently pick up the failed switch.
    await manager.loadSession(sid, 'C:/p')
    expect(loadCalls.at(-1)!.text).not.toContain('FAKE_NOTE_PROMPT')
  })

  test('a failed pending reload restores the store, reports, and does not continue', async () => {
    await setup()
    const sid = await sessionThenSwitchOn()
    manager.send(sid, 'a')
    manager.send(sid, 'b')
    await expect(manager.reloadSession(sid)).resolves.toBe('deferred')
    failNextLoad = 'load refused'
    endTurn()
    await flush()
    expect(hostEvents('reload')).toEqual([
      { kind: 'reload', phase: 'start' },
      { kind: 'reload', phase: 'failed', message: 'load refused' }
    ])
    expect(store.get(sid)).toEqual({ 'fake.note': false })
    expect(calls).toEqual(['prompt:a', 'load'])
    expect(queue.list(sid).map((q) => q.text)).toEqual(['b'])
    // The session still works with what agy really has.
    expect(manager.send(sid, 'c')).toBe('sent')
  })

  test('after a failed pending reload, a later idle reload does not send the held queue', async () => {
    await setup()
    const sid = await sessionThenSwitchOn()
    manager.send(sid, 'a')
    manager.send(sid, 'b')
    await manager.reloadSession(sid)
    failNextLoad = 'load refused'
    endTurn()
    await flush()
    store.set(sid, { 'fake.note': true }) // the user switches it on again
    await expect(manager.reloadSession(sid)).resolves.toBe('reloaded')
    await flush()
    expect(calls).toEqual(['prompt:a', 'load', 'load'])
    expect(queue.list(sid).map((q) => q.text)).toEqual(['b'])
  })

  test('loadedIds lists tracked sessions', async () => {
    await setup()
    expect(manager.loadedIds()).toEqual([])
    const { sessionId } = await manager.newSession('C:/p')
    expect(manager.loadedIds()).toEqual([sessionId])
  })

  test('cwdOf gives the folder of a loaded session and null otherwise', async () => {
    await setup()
    expect(manager.cwdOf('nope')).toBeNull()
    const { sessionId } = await manager.newSession('C:/p')
    expect(manager.cwdOf(sessionId)).toBe('C:/p')
  })
})

describe('hot reload via session/resume', () => {
  test('uses session/resume without clearing transcript, keeps deferred asks, and preserves fork history', async () => {
    await setup(20)
    const resumeCalls: { sessionId: string; prompt: string }[] = []
    const closed: string[] = []
    acp.canResumeSession = true
    acp.canCloseSession = true
    acp.closeSession = async (sessionId: string) => {
      closed.push(sessionId)
    }
    acp.resumeSession = async (
      sessionId: string,
      _cwd: string,
      _servers: McpServerSpec[],
      prompt: string
    ) => {
      calls.push('resume')
      resumeCalls.push({ sessionId, prompt })
      return { sessionId, configOptions: CONFIG }
    }

    const sid = await sessionThenSwitchOn()
    let view = emptyView(sid, { cwd: 'C:/p' })
    manager.send(sid, 'hello')
    view = applyHostEvent(view, { kind: 'turn_start', text: 'hello' })
    acp.emit('update', sid, {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: 'world' }
    })
    const hostKey = newCalls[0].servers[0].env.find((e) => e.name === 'AGY_HOST_SESSION_KEY')!.value
    const questions: AskQuestion[] = [{ question: 'Keep?', options: [{ label: 'Yes' }] }]
    await expect(
      manager.handleBridgeCall(hostKey, 'ask_choices', { questions })
    ).resolves.toMatchObject({ deferred: true })
    endTurn()
    await flush()

    const beforeCount = hostEvents('ask').length
    const prevEvents = hostEvents().length
    await expect(manager.reloadSession(sid)).resolves.toBe('reloaded')
    const delta = hostEvents().slice(prevEvents)

    expect(loadCalls).toHaveLength(0)
    expect(resumeCalls).toHaveLength(1)
    expect(resumeCalls[0].prompt).toContain('FAKE_NOTE_PROMPT')
    expect(closed).toEqual([sid])
    expect(delta).toEqual([
      { kind: 'reload', phase: 'start', mode: 'resume' },
      { kind: 'reload', phase: 'done', configOptions: CONFIG }
    ])
    // Applying the reload events preserves existing transcript items.
    view = { ...view, items: [...view.items, { type: 'agent', id: 'a1', text: 'world' }] }
    const afterView = delta.reduce(applyHostEvent, view)
    expect(afterView.items).toEqual(view.items)
    expect(afterView.applying).toBe(false)
    expect(hostEvents('ask')).toHaveLength(beforeCount)
    // Fork history survived hot reload without replay.
    acp.newSession = async () => ({ sessionId: 's-fork', configOptions: CONFIG })
    const forked = await manager.forkSession(sid, 1, 'After Resume')
    expect(forked.init.sessionId).toBe('s-fork')
    expect(hostEvents('fork_history')).toContainEqual(
      expect.objectContaining({
        turns: [{ user: 'hello', assistant: 'world' }]
      })
    )
  })

  test('falls back cleanly to session/load with load-mode reload/start when session/resume rejects', async () => {
    await setup()
    acp.canResumeSession = true
    acp.canCloseSession = true
    acp.closeSession = async () => {}
    acp.resumeSession = async () => {
      calls.push('resume-fail')
      throw new Error('resume rejected')
    }
    const sid = await sessionThenSwitchOn()
    await expect(manager.reloadSession(sid)).resolves.toBe('reloaded')
    expect(calls).toEqual(['resume-fail', 'load'])
    expect(hostEvents('reload')).toEqual([
      { kind: 'reload', phase: 'start', mode: 'resume' },
      { kind: 'reload', phase: 'start' },
      { kind: 'reload', phase: 'done', configOptions: CONFIG }
    ])
  })
})
