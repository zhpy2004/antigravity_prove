// Zero-dependency stand-in for `agy acp` used by tests.
// Speaks newline-delimited JSON-RPC 2.0 over stdio, replays real Phase 1 payloads.
// The script for a prompt is chosen by the prompt text (see `scripts` below).
// If FAKE_AGY_LOG is set, every inbound message is appended there as a JSON line.
import { readFileSync, appendFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { spawn } from 'node:child_process'

const here = dirname(fileURLToPath(import.meta.url))
const fixture = (name) => JSON.parse(readFileSync(join(here, name), 'utf8'))
const SESSION_NEW = fixture('session-new.json')
const TURN1 = fixture('turn1-updates.json')
const PERM_WRITE = fixture('permission-write.json')
/** PERM_WRITE aimed at another file (the recorded one writes into ~/.gemini, a sensitive path). */
function permWriteAt(path) {
  const tc = PERM_WRITE.toolCall
  const args = { ...tc.args, Path: path }
  const slashed = path.replace(/\\/g, '/')
  const toolCall = {
    ...tc,
    args,
    rawInput: args,
    title: `File ${slashed}`,
    locations: [{ path: slashed }],
    content: [{ type: 'diff', path, newText: args.Content }]
  }
  return { ...PERM_WRITE, toolCall }
}
const LOG = process.env.FAKE_AGY_LOG

let nextOutId = 1
let sessionCount = 0
const sessions = new Map() // sessionId -> { mcpServers, cancel?: () => void }
const configBySession = new Map() // sessionId -> configOptions after set_config_option
const outPending = new Map() // our request id -> resolve

const send = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n')
const notifyUpdate = (sessionId, update) =>
  send({ method: 'session/update', params: { sessionId, update } })
const requestClient = (method, params) =>
  new Promise((resolve) => {
    const id = `fake-${nextOutId++}`
    outPending.set(id, resolve)
    send({ id, method, params })
  })
const tick = () => new Promise((r) => setTimeout(r, 1))

function waitCancel(sessionId) {
  return new Promise((resolve) => {
    sessions.get(sessionId).cancel = resolve
  })
}

// ---- minimal MCP client, used by scripts that drive the injected agyhost server ----
function startMcp(spec) {
  const env = { ...process.env }
  for (const { name, value } of spec.env) env[name] = value
  const child = spawn(spec.command, spec.args, {
    env,
    stdio: ['pipe', 'pipe', 'inherit'],
    windowsHide: true
  })
  const pending = new Map()
  let id = 1
  createInterface({ input: child.stdout }).on('line', (line) => {
    let m
    try {
      m = JSON.parse(line)
    } catch {
      return
    }
    const p = pending.get(m.id)
    if (p) {
      pending.delete(m.id)
      p(m)
    }
  })
  const call = (method, params) =>
    new Promise((resolve) => {
      const myId = id++
      pending.set(myId, resolve)
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: myId, method, params }) + '\n')
    })
  return {
    async init() {
      await call('initialize', {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'fake-agy', version: '0' }
      })
      child.stdin.write(
        JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n'
      )
    },
    callTool: (name, args) => call('tools/call', { name, arguments: args }),
    kill: () => child.kill()
  }
}

async function permissionFor(sessionId, name, args) {
  const toolCall = {
    sessionUpdate: 'tool_call',
    toolCallId: `call_${name}_${nextOutId}`,
    name,
    args,
    status: 'pending',
    kind: 'other',
    title: `Run ${name}`,
    rawInput: args
  }
  notifyUpdate(sessionId, { ...toolCall, status: 'in_progress' })
  const res = await requestClient('session/request_permission', {
    sessionId,
    toolCall,
    options: [
      { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
      { optionId: 'deny', name: 'Deny', kind: 'reject_once' }
    ]
  })
  return res?.outcome?.outcome === 'selected' && res.outcome.optionId === 'allow'
}

const scripts = {
  async '/usage'(sessionId) {
    notifyUpdate(sessionId, {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: '### Quota\n- **Gemini Models**\n' }
    })
    await tick()
    notifyUpdate(sessionId, {
      sessionUpdate: 'agent_message_chunk',
      content: {
        type: 'text',
        text: '  - Weekly Limit Remaining: 52% (resets 2026-12-27 08:53:45 UTC)\n'
      }
    })
    await tick()
    return 'end_turn'
  },
  // The real error text agy returns when the weekly quota is used up (2026-11-26 log).
  async 'quota-error'() {
    throw Object.assign(
      new Error(
        'RESOURCE_EXHAUSTED (code 429): Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 147h10m53s.'
      ),
      { code: -32000 }
    )
  },
  async replay(sessionId) {
    for (const u of TURN1) {
      notifyUpdate(sessionId, u)
      await tick()
    }
    return 'end_turn'
  },
  // A turn whose PromptResponse carries usage (Phase 1 keys, plus junk the host must drop).
  async 'with-usage'() {
    return {
      stopReason: 'end_turn',
      usage: {
        inputTokens: 1200,
        outputTokens: 300,
        cachedReadTokens: 800,
        thoughtTokens: 50,
        totalTokens: 2300,
        bogus: 'x',
        nothing: null
      }
    }
  },
  async 'needs-permission'(sessionId) {
    const res = await requestClient('session/request_permission', { ...PERM_WRITE, sessionId })
    if (res?.outcome?.outcome === 'cancelled') return 'cancelled'
    return 'end_turn'
  },
  async 'needs-permission-project'(sessionId) {
    const req = { ...permWriteAt('C:\\w\\out.txt'), sessionId }
    const res = await requestClient('session/request_permission', req)
    return res?.outcome?.outcome === 'cancelled' ? 'cancelled' : 'end_turn'
  },
  async 'needs-permission-dotenv'(sessionId) {
    const req = { ...permWriteAt('C:\\w\\.env'), sessionId }
    const res = await requestClient('session/request_permission', req)
    return res?.outcome?.outcome === 'cancelled' ? 'cancelled' : 'end_turn'
  },
  async hang(sessionId) {
    await waitCancel(sessionId)
    return 'cancelled'
  },
  // The turn finishes normally even though the user pressed Esc (race at turn end).
  async 'ignore-cancel'(sessionId) {
    await waitCancel(sessionId)
    return 'end_turn'
  },
  async crash() {
    process.exit(3)
  },
  async 'schedule-with-agyhost'(sessionId) {
    const mcp = startMcp(sessions.get(sessionId).mcpServers[0])
    const task = { name: 'Weekday check', cron: '0 18 * * 1-5', prompt: 'Summarize changes' }
    try {
      await mcp.init()
      if (await permissionFor(sessionId, 'mcp_agyhost_work_schedule', task)) {
        const answer = await mcp.callTool('work_schedule', task)
        if (LOG)
          appendFileSync(
            LOG,
            JSON.stringify({ method: 'fake/schedule', params: answer.result }) + '\n'
          )
      }
      return 'end_turn'
    } finally {
      mcp.kill()
    }
  },
  async 'call-agyhost'(sessionId) {
    const mcp = startMcp(sessions.get(sessionId).mcpServers[0])
    await mcp.init()
    const items = [
      { content: 'Read files', status: 'completed' },
      { content: 'Write summary', status: 'in_progress' }
    ]
    if (await permissionFor(sessionId, 'mcp_agyhost_update_plan', { items, toolSummary: 'plan' }))
      await mcp.callTool('update_plan', { items, toolSummary: 'plan' })
    const wrap = { recap: 'Did the thing.', actions: [{ label: 'Ship it', prompt: 'ship it' }] }
    if (await permissionFor(sessionId, 'mcp_agyhost_wrap_up', { ...wrap, toolSummary: 'wrap' }))
      await mcp.callTool('wrap_up', { ...wrap, toolSummary: 'wrap' })
    mcp.kill()
    return 'end_turn'
  },
  // Like a real model after the host defers: logs what ask_choices returned, ends the turn.
  async 'ask-then-end'(sessionId) {
    const mcp = startMcp(sessions.get(sessionId).mcpServers[0])
    await mcp.init()
    const questions = [{ question: 'Red or Blue?', options: [{ label: 'Red' }, { label: 'Blue' }] }]
    if (!(await permissionFor(sessionId, 'mcp_agyhost_ask_choices', { questions })))
      return 'end_turn'
    const answer = await mcp.callTool('ask_choices', { questions })
    if (LOG)
      appendFileSync(
        LOG,
        JSON.stringify({ method: 'fake/ask_result', params: answer.result }) + '\n'
      )
    mcp.kill()
    return 'end_turn'
  },
  async 'ask-then-hang'(sessionId) {
    const mcp = startMcp(sessions.get(sessionId).mcpServers[0])
    await mcp.init()
    const questions = [{ question: 'A or B?', options: [{ label: 'A' }, { label: 'B' }] }]
    if (!(await permissionFor(sessionId, 'mcp_agyhost_ask_choices', { questions })))
      return 'end_turn'
    const cancelled = waitCancel(sessionId)
    const answer = await mcp.callTool('ask_choices', { questions })
    if (LOG)
      appendFileSync(
        LOG,
        JSON.stringify({ method: 'fake/ask_result', params: answer.result }) + '\n'
      )
    await cancelled
    mcp.kill()
    return 'cancelled'
  }
}

async function handleRequest(id, method, params) {
  switch (method) {
    case 'initialize': {
      // The real agy 1.5.9 answer (test/fixtures/agy-cli/initialize.json).
      const { protocolVersion, agentCapabilities, agentInfo, authMethods } =
        fixture('agy-cli/initialize.json')
      const sessionCapabilities = {
        ...agentCapabilities.sessionCapabilities,
        ...(process.env.FAKE_AGY_CAP_FORK === '1' ? { fork: {} } : {})
      }
      return {
        protocolVersion,
        agentCapabilities: { ...agentCapabilities, sessionCapabilities },
        agentInfo,
        authMethods
      }
    }
    // Never call the real agy's logout to test anything: it logs out for real (2026-11-27).
    case 'logout':
      return {}
    case 'authenticate':
      return {}
    case 'session/new':
    case 'session/load':
    case 'session/resume':
    case 'session/fork': {
      if (method === 'session/load' && params.cwd === 'C:\\fail')
        throw Object.assign(new Error('load failed'), { code: -32000 })
      if (method === 'session/resume' && params.sessionId === 'missing-session')
        throw Object.assign(new Error('session not found'), { code: -32002 })
      sessionCount++
      const sessionId =
        method === 'session/load' || method === 'session/resume'
          ? params.sessionId
          : method === 'session/fork'
            ? `${params.sessionId}-fork-${sessionCount}`
            : sessionCount === 1
              ? SESSION_NEW.sessionId
              : `${SESSION_NEW.sessionId}-${sessionCount}`
      sessions.set(sessionId, { mcpServers: params.mcpServers ?? [] })
      return { ...SESSION_NEW, sessionId }
    }
    case 'session/list':
      return { sessions: [{ sessionId: 's-old', title: 'Old one', cwd: 'C:\\w' }] }
    case 'session/set_config_option': {
      // Like real agy: answers with the full updated list. Switching to a Claude model changes
      // which thinking levels exist (here: only "high"), as seen on 2026-11-27.
      const opts = (configBySession.get(params.sessionId) ?? SESSION_NEW.configOptions).map((o) =>
        o.id === params.configId ? { ...o, currentValue: params.value } : o
      )
      const claude = params.configId === 'model' && String(params.value).startsWith('claude')
      const next = claude
        ? opts.map((o) =>
            o.id === 'thought_level'
              ? { ...o, currentValue: 'high', options: o.options.filter((x) => x.value === 'high') }
              : o
          )
        : opts
      configBySession.set(params.sessionId, next)
      return { configOptions: next }
    }
    case 'session/close':
      sessions.delete(params.sessionId)
      return {}
    case 'session/prompt': {
      const text = params.prompt?.map((p) => p.text ?? '').join('') ?? ''
      const script = scripts[text] ?? scripts.replay
      const out = await script(params.sessionId)
      return typeof out === 'string' ? { stopReason: out } : out
    }
    default:
      throw Object.assign(new Error(`Method not found: ${method}`), { code: -32601 })
  }
}

createInterface({ input: process.stdin }).on('line', (line) => {
  let msg
  try {
    msg = JSON.parse(line)
  } catch {
    return
  }
  if (LOG && msg.method)
    appendFileSync(LOG, JSON.stringify({ method: msg.method, params: msg.params }) + '\n')
  if (msg.method === 'session/cancel') {
    const s = sessions.get(msg.params?.sessionId)
    s?.cancel?.()
    return
  }
  if (msg.method && msg.id !== undefined) {
    handleRequest(msg.id, msg.method, msg.params).then(
      (result) => send({ id: msg.id, result }),
      (e) => send({ id: msg.id, error: { code: e.code ?? -32603, message: e.message } })
    )
    return
  }
  if (msg.id !== undefined && outPending.has(msg.id)) {
    const r = outPending.get(msg.id)
    outPending.delete(msg.id)
    r(msg.result)
  }
})
