// agyhost: zero-dependency stdio MCP server that agy launches for each session.
// It exposes update_plan / wrap_up / ask_choices and forwards each call to the
// Antigravity Desktop host over a loopback HTTP bridge with a per-session token.
//
// Uses node:http (never the global fetch): undici's default 300 s headersTimeout
// would cut off an ask_choices the user takes longer than 5 minutes to answer.
import { createInterface } from 'node:readline'
import http from 'node:http'

const BRIDGE_URL = process.env.AGY_HOST_BRIDGE_URL || ''
const TOKEN = process.env.AGY_HOST_BRIDGE_TOKEN || ''
const HOST_KEY = process.env.AGY_HOST_SESSION_KEY || ''

const STATUS = ['pending', 'in_progress', 'completed']

const TOOLS = [
  {
    name: 'update_plan',
    description:
      'Show or replace the plan in the desktop plan box. Send the whole plan every time (1-12 short imperative steps); keep exactly one step in_progress while working.',
    inputSchema: {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          minItems: 1,
          maxItems: 12,
          items: {
            type: 'object',
            properties: { content: { type: 'string' }, status: { type: 'string', enum: STATUS } },
            required: ['content', 'status']
          }
        }
      },
      required: ['items']
    }
  },
  {
    name: 'wrap_up',
    description:
      'Call last in a turn where you used tools: a 2-3 sentence recap (max 300 chars) of what changed and what is not done or not verified. Optional actions (max 3) are buttons whose prompt is sent back to you verbatim.',
    inputSchema: {
      type: 'object',
      properties: {
        recap: { type: 'string', maxLength: 300 },
        actions: {
          type: 'array',
          maxItems: 3,
          items: {
            type: 'object',
            properties: { label: { type: 'string', maxLength: 24 }, prompt: { type: 'string' } },
            required: ['label', 'prompt']
          }
        }
      },
      required: ['recap']
    }
  },
  {
    name: 'ask_choices',
    description:
      'Ask the user 1-4 multiple-choice questions when you are blocked on a decision only they can make. Waits up to about 2.5 minutes; returns {"answers":{...}} keyed by question text, {"cancelled":true}, or {"deferred":true} if the user has not answered yet. On "deferred", end your turn without guessing: the answer will arrive as the user\'s next message.',
    inputSchema: {
      type: 'object',
      properties: {
        questions: {
          type: 'array',
          minItems: 1,
          maxItems: 4,
          items: {
            type: 'object',
            properties: {
              question: { type: 'string' },
              header: { type: 'string' },
              options: {
                type: 'array',
                minItems: 2,
                maxItems: 4,
                items: {
                  type: 'object',
                  properties: { label: { type: 'string' }, description: { type: 'string' } },
                  required: ['label']
                }
              },
              multiSelect: { type: 'boolean' }
            },
            required: ['question', 'options']
          }
        }
      },
      required: ['questions']
    }
  }
]

// Tools added by plugins, passed by the host as JSON in AGY_HOST_EXTRA_TOOLS. The host has
// already checked the feature switch; the script only relays. Anything unusable is ignored,
// and a plugin tool can never replace one of the built-in tools above.
function parseExtraTools(raw) {
  if (!raw) return []
  let list
  try {
    list = JSON.parse(raw)
  } catch {
    return []
  }
  if (!Array.isArray(list)) return []
  const taken = new Set(TOOLS.map((t) => t.name))
  const out = []
  for (const t of list) {
    if (!t || typeof t.name !== 'string' || !t.name || taken.has(t.name)) continue
    taken.add(t.name)
    out.push({
      name: t.name,
      description: typeof t.description === 'string' ? t.description : '',
      inputSchema:
        t.inputSchema && typeof t.inputSchema === 'object' && !Array.isArray(t.inputSchema)
          ? t.inputSchema
          : { type: 'object' }
    })
  }
  return out
}

const EXTRA_TOOLS = parseExtraTools(process.env.AGY_HOST_EXTRA_TOOLS)
const EXTRA_NAMES = new Set(EXTRA_TOOLS.map((t) => t.name))

const isStr = (x) => typeof x === 'string'
const isArr = (x, min, max) => Array.isArray(x) && x.length >= min && x.length <= max

// Validate and keep only the fields we define (drops agy's extra `toolSummary` etc.).
function clean(name, a) {
  if (!a || typeof a !== 'object') a = {}
  if (name === 'update_plan') {
    if (!isArr(a.items, 1, 12)) throw new Error('items must be an array of 1-12 steps')
    return {
      items: a.items.map((it) => {
        if (!it || !isStr(it.content) || !STATUS.includes(it.status))
          throw new Error('each item needs content and a valid status')
        return { content: it.content, status: it.status }
      })
    }
  }
  if (name === 'wrap_up') {
    if (!isStr(a.recap)) throw new Error('recap is required')
    const out = { recap: a.recap }
    if (a.actions !== undefined) {
      if (!Array.isArray(a.actions)) throw new Error('actions must be an array')
      out.actions = a.actions
        .filter((x) => x && isStr(x.label) && isStr(x.prompt))
        .map((x) => ({ label: x.label, prompt: x.prompt }))
    }
    return out
  }
  if (name === 'ask_choices') {
    if (!isArr(a.questions, 1, 4)) throw new Error('questions must be an array of 1-4 questions')
    return {
      questions: a.questions.map((q) => {
        if (!q || !isStr(q.question) || !isArr(q.options, 2, 4))
          throw new Error('each question needs text and 2-4 options')
        const out = {
          question: q.question,
          options: q.options.map((o) => {
            if (!o || !isStr(o.label)) throw new Error('each option needs a label')
            return isStr(o.description)
              ? { label: o.label, description: o.description }
              : { label: o.label }
          })
        }
        if (isStr(q.header)) out.header = q.header
        if (typeof q.multiSelect === 'boolean') out.multiSelect = q.multiSelect
        return out
      })
    }
  }
  throw new Error(`Unknown tool: ${name}`)
}

function callHost(tool, args) {
  return new Promise((resolve, reject) => {
    let url
    try {
      url = new URL('/v1/call', BRIDGE_URL)
    } catch {
      reject(new Error('host bridge URL not configured'))
      return
    }
    const body = JSON.stringify({ tool, args })
    const req = http.request(
      url,
      {
        method: 'POST',
        timeout: 0, // never time out: the user may take a long time to answer
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(body),
          authorization: `Bearer ${TOKEN}`,
          'x-agyhost-key': HOST_KEY
        }
      },
      (res) => {
        let raw = ''
        res.setEncoding('utf8')
        res.on('data', (c) => (raw += c))
        res.on('end', () => {
          let json = null
          try {
            json = JSON.parse(raw)
          } catch {
            /* ignore */
          }
          if (res.statusCode === 200) resolve(json ? json.result : null)
          else {
            const err = new Error(
              `host bridge returned ${res.statusCode}${json && json.error ? `: ${json.error}` : ''}`
            )
            // The host's own message (what a plugin tool threw), for plugin tool results.
            if (json && typeof json.error === 'string') err.hostMessage = json.error
            reject(err)
          }
        })
        res.on('error', reject)
      }
    )
    req.on('error', reject)
    req.end(body)
  })
}

const legacy = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
const modern = '2026-07-28'
const info = { name: 'agyhost', version: '0.2.0' }
const modernRequests = new Map()
const send = (obj) => {
  const method = modernRequests.get(obj.id)
  modernRequests.delete(obj.id)
  if (method && obj.result) {
    obj.result.resultType = 'complete'
    obj.result._meta = { 'io.modelcontextprotocol/serverInfo': info }
    if (method === 'tools/list' || method === 'server/discover') {
      obj.result.ttlMs = 0
      obj.result.cacheScope = 'private'
    }
  }
  process.stdout.write(JSON.stringify(obj) + '\n')
}
const toolText = (id, text, isError = false) =>
  send({
    jsonrpc: '2.0',
    id,
    result: { content: [{ type: 'text', text }], ...(isError ? { isError: true } : {}) }
  })

async function onExtraToolCall(id, name, rawArgs) {
  const args =
    rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? { ...rawArgs } : {}
  delete args.toolSummary // agy adds this to every call
  try {
    const result = await callHost(name, args)
    if (name === 'dev_preview_screenshot' && typeof result?.image === 'string') {
      send({
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'image', mimeType: 'image/jpeg', data: result.image }] }
      })
    } else toolText(id, JSON.stringify(result ?? null))
  } catch (e) {
    toolText(id, e.hostMessage ?? `Antigravity Desktop is not reachable: ${e.message}`, true)
  }
}

async function onToolCall(id, params) {
  const name = params && params.name
  if (EXTRA_NAMES.has(name)) return onExtraToolCall(id, name, params.arguments)
  let args
  try {
    args = clean(name, params && params.arguments)
  } catch (e) {
    toolText(id, `Invalid arguments: ${e.message}`, true)
    return
  }
  try {
    const result = await callHost(name, args)
    if (name === 'update_plan') toolText(id, 'Plan updated.')
    else if (name === 'wrap_up') toolText(id, 'Wrap-up shown.')
    else toolText(id, JSON.stringify(result ?? { cancelled: true }))
  } catch (e) {
    toolText(id, `Antigravity Desktop is not reachable: ${e.message}`, true)
  }
}

createInterface({ input: process.stdin, crlfDelay: Infinity }).on('line', (line) => {
  const trimmed = line.trim()
  if (!trimmed) return
  let msg
  try {
    msg = JSON.parse(trimmed)
  } catch {
    return
  }
  if (!msg || typeof msg !== 'object') return
  const { id, method, params } = msg
  if (id === undefined || id === null) return // notifications (e.g. notifications/initialized)
  const version = params?._meta?.['io.modelcontextprotocol/protocolVersion']
  if (version !== undefined && version !== modern) {
    send({
      jsonrpc: '2.0',
      id,
      error: {
        code: -32022,
        message: 'Unsupported protocol version',
        data: { supported: [modern, ...legacy], requested: version }
      }
    })
    return
  }
  if (version === modern || method === 'server/discover') modernRequests.set(id, method)
  switch (method) {
    case 'server/discover':
      send({
        jsonrpc: '2.0',
        id,
        result: { supportedVersions: [modern, ...legacy], capabilities: { tools: {} } }
      })
      return
    case 'initialize':
      send({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: legacy.includes(params?.protocolVersion)
            ? params.protocolVersion
            : legacy[0],
          capabilities: { tools: {} },
          serverInfo: info
        }
      })
      return
    case 'ping':
      send({ jsonrpc: '2.0', id, result: {} })
      return
    case 'tools/list':
      send({ jsonrpc: '2.0', id, result: { tools: [...TOOLS, ...EXTRA_TOOLS] } })
      return
    case 'tools/call':
      void onToolCall(id, params)
      return
    default:
      send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } })
  }
})
