import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import type { AddressInfo } from 'node:net'

export type BridgeHandler = (
  hostKey: string,
  tool: string,
  args: Record<string, unknown>
) => Promise<unknown>

const MAX_BODY = 1024 * 1024

/**
 * Loopback HTTP bridge the injected agyhost MCP script calls back into.
 * Protocol: POST /v1/call, `authorization: Bearer <token>`, `x-agyhost-key: <hostKey>`,
 * body {tool, args} → 200 {result} | 401 | 403 | 404 | 500 {error}.
 */
export class HostBridgeServer {
  private http: Server | null = null
  private tokens = new Map<string, Buffer>() // hostKey → token bytes

  private closing = new Set<Promise<void>>()
  private children = new Map<
    string,
    {
      parent: string
      name: string
      handle: BridgeHandler
      close: () => Promise<void>
      status: () => 'connecting' | 'connected' | 'disconnected' | 'error'
      cancel: () => void
    }
  >()

  registerChild(
    parent: string,
    name: string,
    binding: {
      handle: BridgeHandler
      close: () => Promise<void>
      status: () => 'connecting' | 'connected' | 'disconnected' | 'error'
      cancel: () => void
    }
  ): { hostKey: string; token: string } {
    if (!this.tokens.has(parent)) throw new Error('unknown session')
    const grant = this.registerSession()
    this.children.set(grant.hostKey, { parent, name, ...binding })
    return grant
  }

  connection(
    parent: string,
    name: string
  ): 'connecting' | 'connected' | 'disconnected' | 'error' | undefined {
    return [...this.children.values()].find((c) => c.parent === parent && c.name === name)?.status()
  }
  cancelChildren(parent: string): void {
    for (const child of this.children.values()) if (child.parent === parent) child.cancel()
  }
  revokeChild(parent: string, name: string): void {
    for (const [key, c] of this.children)
      if (c.parent === parent && c.name === name) this.unregisterSession(key)
  }
  constructor(private handler: BridgeHandler) {}

  private baseUrl: string | null = null

  /** Base URL after start(), e.g. http://127.0.0.1:51234. */
  get url(): string {
    if (!this.baseUrl) throw new Error('bridge not started')
    return this.baseUrl
  }

  /** Read-only access for tests/diagnostics. */
  get server(): Server | null {
    return this.http
  }

  start(): Promise<{ url: string }> {
    const srv = createServer((req, res) => void this.onRequest(req, res))
    // ask_choices may wait on the user for many minutes; Node's default 300 s
    // requestTimeout would cut it off. headersTimeout stays at its default.
    srv.requestTimeout = 0
    srv.timeout = 0
    this.http = srv
    return new Promise((resolve, reject) => {
      srv.once('error', reject)
      srv.listen(0, '127.0.0.1', () => {
        const { port } = srv.address() as AddressInfo
        this.baseUrl = `http://127.0.0.1:${port}`
        resolve({ url: this.baseUrl })
      })
    })
  }

  registerSession(): { hostKey: string; token: string } {
    const hostKey = randomUUID()
    const token = randomBytes(32).toString('hex')
    this.tokens.set(hostKey, Buffer.from(token, 'utf8'))
    return { hostKey, token }
  }

  unregisterSession(hostKey: string): void {
    this.tokens.delete(hostKey)
    const child = this.children.get(hostKey)
    if (child) {
      const closing = child
        .close()
        .catch(() => {})
        .finally(() => this.closing.delete(closing))
      this.closing.add(closing)
    }
    this.children.delete(hostKey)
    for (const [key, c] of this.children) if (c.parent === hostKey) this.unregisterSession(key)
  }

  async stop(): Promise<void> {
    for (const key of this.tokens.keys()) this.unregisterSession(key)
    await Promise.all(this.closing)
    const srv = this.http
    this.http = null
    if (!srv) return Promise.resolve()
    return new Promise((resolve) => {
      srv.closeAllConnections?.()
      srv.close(() => resolve())
    })
  }

  private knownToken(token: Buffer): boolean {
    for (const t of this.tokens.values())
      if (t.length === token.length && timingSafeEqual(t, token)) return true
    return false
  }

  private async onRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const reply = (status: number, body?: unknown): void => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
      res.end(body === undefined ? '' : JSON.stringify(body))
    }
    if (req.method !== 'POST' || (req.url ?? '').split('?')[0] !== '/v1/call')
      return reply(404, { error: 'not found' })

    const m = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '')
    if (!m) return reply(401, { error: 'missing token' })
    const token = Buffer.from(m[1], 'utf8')
    const hostKey = String(req.headers['x-agyhost-key'] ?? '')
    const expected = this.tokens.get(hostKey)
    // Unknown / unregistered hostKey → 403. Known hostKey: another session's token → 403, garbage → 401.
    if (!expected) return reply(403, { error: 'forbidden' })
    if (expected.length !== token.length || !timingSafeEqual(expected, token)) {
      return this.knownToken(token)
        ? reply(403, { error: 'forbidden' })
        : reply(401, { error: 'bad token' })
    }

    let raw = ''
    let size = 0
    req.setEncoding('utf8')
    try {
      await new Promise<void>((resolve, reject) => {
        req.on('data', (c: string) => {
          size += Buffer.byteLength(c)
          if (size > MAX_BODY) reject(new Error('body too large'))
          else raw += c
        })
        req.on('end', resolve)
        req.on('error', reject)
      })
    } catch (e) {
      return reply(413, { error: e instanceof Error ? e.message : 'bad body' })
    }

    // A slow body can outlive its grant. Never route a revoked child to the host handler.
    if (this.tokens.get(hostKey) !== expected) return reply(403, { error: 'forbidden' })
    let body: { tool?: unknown; args?: unknown } | null
    try {
      body = JSON.parse(raw)
    } catch {
      return reply(400, { error: 'invalid json' })
    }
    if (!body || typeof body.tool !== 'string') return reply(400, { error: 'missing tool' })
    const args =
      body.args && typeof body.args === 'object' ? (body.args as Record<string, unknown>) : {}

    try {
      const result = await (this.children.get(hostKey)?.handle ?? this.handler)(
        hostKey,
        body.tool,
        args
      )
      reply(200, { result: result ?? null })
    } catch (e) {
      reply(500, { error: e instanceof Error ? e.message : String(e) })
    }
  }
}
