import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { emptyView, applyUpdate, applyHostEvent } from '../../src/shared/transcript'
import type {
  AcpSessionUpdate,
  RequestPermissionParams,
  SessionView,
  ToolItem
} from '../../src/shared/types'

const fx = (n: string) => JSON.parse(readFileSync(resolve(__dirname, '../fixtures', n), 'utf8'))
const TURN1: AcpSessionUpdate[] = fx('turn1-updates.json')
const PERM: RequestPermissionParams = fx('permission-write.json')

const fold = (v: SessionView, us: AcpSessionUpdate[]) => us.reduce(applyUpdate, v)
const tools = (v: SessionView) => v.items.filter((i): i is ToolItem => i.type === 'tool')
const chunk = (text: string): AcpSessionUpdate => ({
  sessionUpdate: 'agent_message_chunk',
  content: { type: 'text', text }
})

describe('folding the real turn1 stream', () => {
  const v = fold(emptyView('s1'), TURN1)

  test('exactly four completed tool items in order', () => {
    expect(tools(v).map((t) => t.name)).toEqual([
      'read_file',
      'write_file',
      'run_command',
      'mcp_probe_mcp_ping'
    ])
    expect(tools(v).every((t) => t.status === 'completed')).toBe(true)
  })

  test('write_file carries a normalized diff', () => {
    const w = tools(v)[1]
    expect(w.diffs[0].newText).toBe('phase1-ok')
    expect(w.diffs[0].path.startsWith('C:\\')).toBe(true)
    expect(w.paths.every((p) => p.startsWith('C:\\'))).toBe(true)
  })

  test('run_command has exit code, output and toolSummary', () => {
    const r = tools(v)[2]
    expect(r.exitCode).toBe(0)
    expect(r.output).toContain('SHELL_OK')
    expect(r.summary).toBe('Echo shell ok')
  })

  test('consecutive agent chunks merge into one agent item', () => {
    const agents = v.items.filter((i) => i.type === 'agent')
    expect(agents).toHaveLength(1)
    expect(agents[0].type === 'agent' && agents[0].text).toContain('PROBE_MARKER_NESTED')
  })

  test('usage is the last usage_update; title from session_info_update', () => {
    expect(v.usage).toEqual({ used: 10676, size: 1048576 })
    expect(v.title).toBe('Phase 1 Core Probe')
  })

  test('user_message_chunk from load replay becomes a user item', () => {
    expect(v.items[0].type).toBe('user')
  })
})

test('agent text interrupted by a tool call splits into two agent items', () => {
  const v = fold(emptyView('s'), [
    chunk('Reading '),
    chunk('the file.'),
    {
      sessionUpdate: 'tool_call',
      toolCallId: 't1',
      name: 'read_file',
      kind: 'read',
      status: 'in_progress',
      title: 'x'
    },
    chunk('Done.')
  ])
  expect(v.items.map((i) => i.type)).toEqual(['agent', 'tool', 'agent'])
  expect(v.items[0].type === 'agent' && v.items[0].text).toBe('Reading the file.')
})

test('thought chunks merge into one thought item', () => {
  const v = fold(emptyView('s'), [
    { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'a' } },
    { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'b' } }
  ])
  expect(v.items).toEqual([expect.objectContaining({ type: 'thought', text: 'ab' })])
})

test('native ACP plan updates are ignored (update_plan is the only source)', () => {
  const v = applyUpdate(emptyView('s'), {
    sessionUpdate: 'plan',
    entries: [{ content: 'x', status: 'pending' }]
  })
  expect(v.plan).toEqual([])
  expect(v.items).toEqual([])
})

test('the live echo of the prompt does not duplicate the user item', () => {
  let v = applyHostEvent(emptyView('s'), { kind: 'turn_start', text: 'hello world' })
  v = applyUpdate(v, {
    sessionUpdate: 'user_message_chunk',
    content: { type: 'text', text: 'hello ' }
  })
  v = applyUpdate(v, {
    sessionUpdate: 'user_message_chunk',
    content: { type: 'text', text: 'world' }
  })
  v = applyUpdate(v, chunk('hi'))
  expect(v.items.filter((i) => i.type === 'user')).toHaveLength(1)
})

test('config, mode and commands updates', () => {
  const init = fx('session-new.json')
  let v = applyUpdate(emptyView('s'), {
    sessionUpdate: 'config_option_update',
    configOptions: init.configOptions
  })
  v = applyUpdate(v, { sessionUpdate: 'current_mode_update', currentModeId: 'plan' })
  v = applyUpdate(v, {
    sessionUpdate: 'available_commands_update',
    availableCommands: [{ name: 'compact', description: 'c' }]
  })
  expect(v.configOptions.find((o) => o.id === 'mode')?.currentValue).toBe('plan')
  expect(v.commands).toEqual([{ name: 'compact', description: 'c' }])
})

describe('host events', () => {
  test('turn_start appends user, sets running, clears wrapup', () => {
    const base = { ...emptyView('s'), wrapup: { recap: 'old', actions: [] } }
    const v = applyHostEvent(base, { kind: 'turn_start', text: 'go' })
    expect(v.items.at(-1)).toMatchObject({ type: 'user', text: 'go' })
    expect(v.running).toBe(true)
    expect(v.wrapup).toBeNull()
  })

  test('turn_end stops running; cancelled adds Interrupted notice', () => {
    let v = applyHostEvent(emptyView('s'), { kind: 'turn_start', text: 'go' })
    v = applyHostEvent(v, { kind: 'turn_end', result: { stopReason: 'end_turn' } })
    expect(v.running).toBe(false)
    expect(v.items.some((i) => i.type === 'notice')).toBe(false)
    v = applyHostEvent(v, { kind: 'turn_end', result: { stopReason: 'cancelled' } })
    expect(v.items.at(-1)).toMatchObject({ type: 'notice', text: 'Interrupted' })
  })

  test('plan replaces steps wholesale; wrapup sets recap', () => {
    let v = applyHostEvent(emptyView('s'), {
      kind: 'plan',
      steps: [{ content: 'a', status: 'in_progress' }]
    })
    v = applyHostEvent(v, { kind: 'plan', steps: [{ content: 'b', status: 'completed' }] })
    expect(v.plan).toEqual([{ content: 'b', status: 'completed' }])
    v = applyHostEvent(v, { kind: 'wrapup', recap: 'r', actions: [{ label: 'L', prompt: 'p' }] })
    expect(v.wrapup).toEqual({ recap: 'r', actions: [{ label: 'L', prompt: 'p' }] })
  })

  test('ask card and its resolution', () => {
    const questions = [{ question: 'Q', options: [{ label: 'A' }, { label: 'B' }] }]
    let v = applyHostEvent(emptyView('s'), { kind: 'ask', askId: 'k1', questions })
    expect(v.items.at(-1)).toMatchObject({ type: 'ask', id: 'k1', questions })
    v = applyHostEvent(v, { kind: 'ask_resolved', askId: 'k1', answers: { Q: 'A' } })
    expect(v.items.at(-1)).toMatchObject({ answers: { Q: 'A' } })
  })

  test('permission card and its resolution; auto resolution without a card is a no-op', () => {
    let v = applyHostEvent(emptyView('s'), { kind: 'permission', requestKey: 'r1', params: PERM })
    expect(v.items.at(-1)).toMatchObject({ type: 'permission', id: 'r1' })
    v = applyHostEvent(v, { kind: 'permission_resolved', requestKey: 'r1', resolution: 'allowed' })
    expect(v.items.at(-1)).toMatchObject({ resolution: 'allowed' })
    const before = v
    v = applyHostEvent(v, { kind: 'permission_resolved', requestKey: 'nope', resolution: 'auto' })
    expect(v.items).toEqual(before.items)
  })

  test('agent_exit marks exited and not running', () => {
    let v = applyHostEvent(emptyView('s'), { kind: 'turn_start', text: 'go' })
    v = applyHostEvent(v, { kind: 'agent_exit', code: 3 })
    expect(v.exited).toBe(true)
    expect(v.running).toBe(false)
  })
})

test('reducers never mutate their input', () => {
  const deepFreeze = <T>(o: T): T => {
    if (o && typeof o === 'object') {
      Object.values(o).forEach(deepFreeze)
      Object.freeze(o)
    }
    return o
  }
  let v = deepFreeze(emptyView('s'))
  for (const u of TURN1) v = deepFreeze(applyUpdate(v, u))
  v = deepFreeze(applyHostEvent(v, { kind: 'turn_start', text: 'x' }))
  v = deepFreeze(applyHostEvent(v, { kind: 'permission', requestKey: 'r', params: PERM }))
  v = deepFreeze(
    applyHostEvent(v, { kind: 'permission_resolved', requestKey: 'r', resolution: 'denied' })
  )
  v = deepFreeze(applyHostEvent(v, { kind: 'turn_end', result: { stopReason: 'cancelled' } }))
  expect(v.running).toBe(false)
})

test('turn_error stops running and shows the error as a notice', () => {
  let v = applyHostEvent(emptyView('s'), { kind: 'turn_start', text: 'go' })
  v = applyHostEvent(v, { kind: 'turn_error', message: 'Internal error' })
  expect(v.running).toBe(false)
  expect(v.items.at(-1)).toMatchObject({ type: 'notice', text: 'Error: Internal error' })
})

describe('reload events', () => {
  const freeze = <T>(o: T): T => {
    if (o && typeof o === 'object') {
      Object.values(o).forEach(freeze)
      Object.freeze(o)
    }
    return o
  }
  const CONFIG = [
    { id: 'model', name: 'Model', currentValue: 'a', options: [{ value: 'a', name: 'A' }] }
  ] as SessionView['configOptions']
  const NEW_CONFIG = [
    { id: 'model', name: 'Model', currentValue: 'b', options: [{ value: 'b', name: 'B' }] }
  ] as SessionView['configOptions']
  const filled = (): SessionView => {
    let v = emptyView('s', {
      cwd: 'C:/p',
      title: 'T',
      tierName: 'Pro',
      configOptions: CONFIG,
      source: 'app'
    })
    v = applyHostEvent(v, { kind: 'turn_start', text: 'hi' })
    v = applyUpdate(v, chunk('hello'))
    v = applyHostEvent(v, { kind: 'plan', steps: [{ content: 'x', status: 'completed' }] })
    v = applyHostEvent(v, { kind: 'turn_end', result: { stopReason: 'end_turn' } })
    return freeze(v)
  }

  test('reload start clears items but keeps cwd, title and config', () => {
    const v = applyHostEvent(filled(), { kind: 'reload', phase: 'start' })
    expect(v).toEqual({
      ...emptyView('s', {
        cwd: 'C:/p',
        title: 'T',
        tierName: 'Pro',
        configOptions: CONFIG,
        source: 'app'
      }),
      loading: true,
      applying: true,
      beforeReload: filled()
    })
  })

  test('reload done clears applying and sets config', () => {
    let v = freeze(applyHostEvent(filled(), { kind: 'reload', phase: 'start' }))
    v = applyUpdate(v, chunk('replayed'))
    v = applyHostEvent(freeze(v), { kind: 'reload', phase: 'done', configOptions: NEW_CONFIG })
    expect(v.loading).toBe(false)
    expect(v.applying).toBe(false)
    expect(v.beforeReload).toBeUndefined()
    expect(v.configOptions).toEqual(NEW_CONFIG)
    expect(v.items).toHaveLength(1)
  })

  test('a re-sent ask after reload rebuilds one deferred card', () => {
    const questions = [{ question: 'Q?', options: [{ label: 'A' }] }]
    const resend = (v: SessionView): SessionView =>
      [
        { kind: 'ask', askId: 'k', questions },
        { kind: 'ask_deferred', askId: 'k' }
      ].reduce((acc, e) => freeze(applyHostEvent(acc, e as never)), v)
    // Through a reload: the view is emptied, then the card comes back.
    let v = resend(freeze(applyHostEvent(filled(), { kind: 'reload', phase: 'start' })))
    v = freeze(applyHostEvent(v, { kind: 'reload', phase: 'done', configOptions: CONFIG }))
    v = resend(applyHostEvent(v, { kind: 'reload', phase: 'start' }))
    v = applyHostEvent(v, { kind: 'reload', phase: 'done', configOptions: CONFIG })
    expect(v.items.filter((i) => i.type === 'ask')).toEqual([
      { type: 'ask', id: 'k', questions, deferred: true }
    ])
    // The card already exists (no reload in between): still exactly one.
    const twice = resend(resend(filled()))
    expect(twice.items.filter((i) => i.type === 'ask')).toEqual([
      { type: 'ask', id: 'k', questions, deferred: true }
    ])
  })

  test('reload failed adds an error notice', () => {
    const v0 = freeze(applyHostEvent(filled(), { kind: 'reload', phase: 'start' }))
    const v = applyHostEvent(v0, { kind: 'reload', phase: 'failed', message: 'load refused' })
    expect(v.loading).toBe(false)
    expect(v.applying).toBe(false)
    expect(v.items.at(-1)).toMatchObject({ type: 'notice', text: 'Error: load refused' })
  })

  test('silent reload failed restores beforeReload without adding a duplicate error notice', () => {
    const base = filled()
    const v0 = freeze(applyHostEvent(base, { kind: 'reload', phase: 'start' }))
    const v = applyHostEvent(v0, {
      kind: 'reload',
      phase: 'failed',
      message: 'load refused',
      silent: true
    })
    expect(v.loading).toBe(false)
    expect(v.applying).toBe(false)
    expect(v.beforeReload).toBeUndefined()
    expect(v.items).toEqual(base.items)
  })
})

test('turn_start clears the previous turn plan', () => {
  let v = applyHostEvent(emptyView('s'), {
    kind: 'plan',
    steps: [{ content: 'old', status: 'completed' }]
  })
  v = applyHostEvent(v, { kind: 'turn_start', text: 'next' })
  expect(v.plan).toEqual([])
})

test('tool startedAt starts and persists across pending transitions until completion or failure', () => {
  let v = applyHostEvent(emptyView('s'), { kind: 'turn_start', text: 'run' })
  v = applyUpdate(
    v,
    {
      sessionUpdate: 'tool_call',
      toolCallId: 't1',
      name: 'run_command',
      kind: 'execute',
      status: 'pending',
      title: 'Run tests'
    },
    1000
  )
  expect(tools(v)[0].startedAt).toBe(1000)

  v = applyUpdate(
    v,
    { sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'in_progress' },
    1500
  )
  expect(tools(v)[0].startedAt).toBe(1000)

  v = applyUpdate(
    v,
    { sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'pending' },
    2000
  )
  expect(tools(v)[0].startedAt).toBe(1000)

  v = applyUpdate(
    v,
    { sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'completed' },
    3000
  )
  expect(tools(v)[0].startedAt).toBeUndefined()

  v = applyUpdate(
    v,
    {
      sessionUpdate: 'tool_call',
      toolCallId: 't2',
      name: 'run_command',
      kind: 'execute',
      status: 'in_progress',
      title: 'Fail cmd'
    },
    4000
  )
  expect(tools(v)[1].startedAt).toBe(4000)
  v = applyUpdate(
    v,
    { sessionUpdate: 'tool_call_update', toolCallId: 't2', status: 'failed' },
    5000
  )
  expect(tools(v)[1].startedAt).toBeUndefined()

  v = applyUpdate(
    v,
    {
      sessionUpdate: 'tool_call',
      toolCallId: 't3',
      name: 'run_command',
      kind: 'execute',
      status: 'pending',
      title: 'Cancelled cmd'
    },
    6000
  )
  expect(tools(v)[2].startedAt).toBe(6000)
  v = applyHostEvent(v, { kind: 'turn_end', result: { stopReason: 'cancelled' } })
  expect(tools(v)[2].startedAt).toBeUndefined()
})

test('explicit post-turn wakeup updates do not merge into prior reply or start timers, and replay stays unmarked', () => {
  let v = applyHostEvent(emptyView('s'), { kind: 'turn_start', text: 'start bg task' })
  v = applyUpdate(v, chunk('Started background task.'))
  v = applyHostEvent(v, { kind: 'turn_end', durationMs: 3200, result: { stopReason: 'end_turn' } })
  expect(v.running).toBe(false)

  // Explicit wakeup agent chunks split cleanly from previous reply.
  v = applyUpdate(v, chunk('Task '), 5000, true)
  v = applyUpdate(v, chunk('done.'), 5100, true)
  expect(v.running).toBe(false)
  expect(v.items.filter((i) => i.type === 'agent')).toEqual([
    expect.objectContaining({ text: 'Started background task.' }),
    expect.objectContaining({ text: 'Task done.', wakeup: true })
  ])
  expect(v.items[0]).toMatchObject({ type: 'user', durationMs: 3200 })
  expect(v.items[1]).not.toHaveProperty('wakeup')

  // Explicit wakeup tool call does not start a turn timer.
  v = applyUpdate(
    v,
    {
      sessionUpdate: 'tool_call',
      toolCallId: 'bg-t1',
      name: 'run_command',
      kind: 'execute',
      status: 'in_progress',
      title: 'cargo test'
    },
    6000,
    true
  )
  expect(tools(v)[0]).toMatchObject({ id: 'bg-t1', wakeup: true })
  expect(tools(v)[0].startedAt).toBeUndefined()

  // Explicit wakeup permission carries wakeup: true.
  v = applyHostEvent(v, { kind: 'permission', requestKey: 'wp1', params: PERM, wakeup: true })
  expect(v.items.at(-1)).toMatchObject({ type: 'permission', id: 'wp1', wakeup: true })
})
