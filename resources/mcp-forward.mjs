// Per-server stdio facade. Only this session's short-lived bridge grant reaches agy.
import { createInterface } from 'node:readline'
import { request } from 'node:http'
const pending = new Map()
function forward(method, params) {
  const body = JSON.stringify({ tool: method, args: params ?? {} })
  return new Promise((resolve, reject) => {
    const req = request(
      new URL('/v1/call', process.env.AGY_HOST_BRIDGE_URL),
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(body),
          authorization: 'Bearer ' + process.env.AGY_HOST_BRIDGE_TOKEN,
          'x-agyhost-key': process.env.AGY_HOST_SESSION_KEY
        }
      },
      (res) => {
        let data = ''
        res.setEncoding('utf8')
        res.on('data', (c) => {
          if (data.length > 24 * 1024 * 1024) res.destroy(new Error())
          else data += c
        })
        res.on('error', reject)
        res.on('end', () => {
          try {
            if (res.statusCode !== 200) throw new Error()
            resolve(JSON.parse(data).result)
          } catch {
            reject(new Error())
          }
        })
      }
    )
    req.setTimeout(175000, () => req.destroy(new Error()))
    req.on('error', reject)
    req.end(body)
  })
}
function send(msg) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n')
}
const input = createInterface({ input: process.stdin, crlfDelay: Infinity })
input.on('line', (line) => {
  let msg
  try {
    msg = JSON.parse(line)
  } catch {
    return
  }
  if (!msg || typeof msg.method !== 'string') return
  const { id, method, params } = msg
  if (method === 'notifications/cancelled') {
    if (pending.delete(params?.requestId))
      void forward('cancel', { id: params.requestId }).catch(() => {})
    return
  }
  if (id == null) return
  if (
    ![
      'initialize',
      'ping',
      'tools/list',
      'tools/call',
      'resources/list',
      'resources/read',
      'resources/templates/list',
      'prompts/list',
      'prompts/get'
    ].includes(method)
  ) {
    send({ id, error: { code: -32601, message: 'Method not found' } })
    return
  }
  if (pending.has(id)) return
  pending.set(id, true)
  void forward('request', { id, method, params: params ?? {} }).then(
    (result) => {
      if (pending.delete(id)) send({ id, result })
    },
    () => {
      if (pending.delete(id))
        send({ id, error: { code: -32603, message: 'MCP request failed or connection revoked' } })
    }
  )
})
input.on('close', () => {
  if (pending.size) void forward('cancel', {}).catch(() => {})
})
