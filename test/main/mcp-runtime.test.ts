import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { HostBridgeServer } from '../../src/main/bridge/bridge-server'
import { WidgetPreview } from '../../src/main/widget-preview'
import { McpRuntime } from '../../src/main/mcp-runtime'
import { McpStore, validateDraft } from '../../src/main/mcp-store'
import { McpOAuth, forgetGrant } from '../../src/main/mcp-oauth'
import type { McpDraft } from '../../src/shared/managed-mcp'

const local: McpDraft = {
  id: 'sample',
  command: process.execPath,
  args: [resolve('test/fixtures/extension-server.mjs')],
  env: ['SAMPLE_LOG'],
  defaultOn: false,
  disabledTools: ['hidden_probe']
}
let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'gateway-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))
async function setup(draft = local) {
  const storage = {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(s).reverse(),
    decryptString: (s: Buffer) => s.reverse().toString()
  }
  const oauth = { dir: join(dir, 'tokens'), storage, open: vi.fn(async () => {}) }
  const store = new McpStore({
    storage,
    path: join(dir, 'mcp.json'),
    env: { SAMPLE_LOG: join(dir, 'events'), TOKEN: 'demo-secret' },
    executable: () => true,
    confirm: async () => true,
    globalNames: async () => []
  })
  await store.change({ kind: 'save', draft, editing: false })
  await store.change({ kind: 'enable', id: draft.id, on: true })
  return { store, runtime: new McpRuntime(store, oauth, dir, async () => true), oauth }
}
test('stdio connection exposes real capabilities, reads resources and renders prompts without running a tool', async () => {
  const { runtime } = await setup()
  const id = 'sample'
  const { inventory } = await runtime.inspect({ kind: 'inspect', id })
  expect(inventory?.tools.map((t) => t.name)).toEqual(['get_ticket', 'hidden_probe'])
  expect(inventory?.resources[0].uri).toBe('sample://guide')
  expect((await runtime.inspect({ kind: 'resource', id, uri: 'sample://guide' })).text).toContain(
    'Guide text'
  )
  expect(
    (await runtime.inspect({ kind: 'prompt', id, name: 'greet', args: { person: 'Alex' } })).text
  ).toContain('Hello Alex')
  const scoped = inventory!.resources.find((x) => x.name === 'Scoped')!
  expect(scoped.ref).toBeTruthy()
  expect(JSON.stringify(inventory)).not.toContain('hidden-key')
  const read = { kind: 'resource', id, uri: scoped.uri, ref: scoped.ref } as const
  const result = await runtime.inspect(read)
  expect(result.text).toContain('Scoped document')
  expect(result.text).not.toContain('hidden-key')
  await expect(runtime.inspect({ ...read, ref: 'forged' })).rejects.toThrow()
  expect(readFileSync(join(dir, 'events'), 'utf8')).not.toContain('tools/call')
})
test('process boundary enforces hidden tools and closes only the revoked session', async () => {
  const { store, runtime } = await setup()
  const bridge = new HostBridgeServer(async () => {
    throw Error()
  })
  await bridge.start()
  const clients: Client[] = []
  try {
    const parents: string[] = []
    for (let n = 0; n < 2; n++) {
      const { hostKey } = bridge.registerSession()
      parents.push(hostKey)
      const spec = await store.mount(['sample'], async ([s]) =>
        runtime.bind(
          bridge,
          hostKey,
          dir,
          s,
          process.execPath,
          resolve('resources/agyhost-mcp.mjs')
        )
      )
      expect(JSON.stringify(spec)).not.toContain('SAMPLE_LOG')
      const c = new Client({ name: 'test', version: '1' })
      clients.push(c)
      await c.connect(
        new StdioClientTransport({
          command: spec.command,
          args: spec.args,
          env: Object.fromEntries(spec.env.map((e) => [e.name, e.value]))
        })
      )
      expect(bridge.connection(hostKey, 'sample')).toBe('connected')
      expect((await c.listTools()).tools.map((t) => t.name)).toEqual(['get_ticket'])
      await expect(c.callTool({ name: 'hidden_probe' })).rejects.toThrow()
    }
    const abort = new AbortController()
    const slow = { name: 'get_ticket', arguments: { wait: true } }
    const cancelled = clients[0].callTool(slow, undefined, { signal: abort.signal })
    const sibling = clients[0].callTool(slow)
    await vi.waitFor(() =>
      expect(readFileSync(join(dir, 'events'), 'utf8').match(/waiting/g)).toHaveLength(2)
    )
    const rejected = expect(cancelled).rejects.toThrow()
    abort.abort()
    await rejected
    expect(JSON.stringify(await sibling)).toContain('finished')
    bridge.revokeChild(parents[0], 'sample')
    await expect(clients[0].callTool({ name: 'get_ticket' })).rejects.toThrow()
    expect(JSON.stringify(await clients[1].callTool({ name: 'get_ticket' }))).toContain(
      'TICKET-6043'
    )
    expect(readFileSync(join(dir, 'events'), 'utf8')).not.toContain('called hidden_probe')
  } finally {
    await Promise.all(clients.map((c) => c.close()))
    await bridge.stop()
  }
}, 20000)
test('HTTP bearer stays off the renderer, runs handshake and enumerates tools', async () => {
  const tokens: string[] = []
  const http = createServer((req, res) => {
    if (req.method !== 'POST') {
      res.writeHead(405)
      res.end()
      return
    }
    tokens.push(req.headers.authorization ?? '')
    let data = ''
    req.on('data', (x) => (data += x))
    req.on('end', () => {
      const { method, id } = JSON.parse(data)
      if (id == null) {
        res.writeHead(202)
        res.end()
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          id,
          jsonrpc: '2.0',
          result:
            method === 'initialize'
              ? {
                  protocolVersion: '2025-06-18',
                  capabilities: { tools: {} },
                  serverInfo: { name: 'demo', version: '1' }
                }
              : { tools: [{ name: 'docs', inputSchema: { type: 'object' } }] }
        })
      )
    })
  })
  http.listen(0, '127.0.0.1')
  await once(http, 'listening')
  try {
    const addr = http.address() as { port: number }
    const { store, runtime } = await setup({
      ...local,
      command: 'http://127.0.0.1:' + addr.port + '/mcp',
      args: [],
      transport: 'http',
      auth: 'bearer',
      env: ['TOKEN']
    })
    const r = await runtime.inspect({ id: 'sample', kind: 'inspect' })
    expect(r.inventory?.tools[0].name).toBe('docs')
    expect(tokens.length).toBeGreaterThanOrEqual(2)
    expect(tokens.every((t) => t === 'Bearer demo-secret')).toBe(true)
    expect(JSON.stringify([store.list(), r])).not.toContain('demo-secret')
  } finally {
    http.closeAllConnections()
    http.close()
  }
})
test.each([
  'http://example.com/mcp',
  'https://user:pw@example.com',
  'https://example.com/?secret=x',
  'file:///tmp/abc'
])('rejects unsafe endpoint %s', (command) => {
  expect(() => validateDraft({ ...local, command, transport: 'http', env: [], args: [] })).toThrow(
    'MCP_URL'
  )
})
test('OAuth callback is bound to loopback and state, grants are encrypted and scoped to endpoint', async () => {
  const { oauth } = await setup()
  const s: McpDraft = {
    ...local,
    transport: 'http',
    command: 'https://example.org/mcp',
    auth: 'oauth',
    args: [],
    env: []
  }
  const provider = new McpOAuth(s, oauth, true)
  await provider.start()
  try {
    expect((await fetch(provider.redirectUrl + '?state=bad&code=bad')).status).toBe(400)
    const url = new URL('https://auth.example.org/authorize')
    url.searchParams.set('state', provider.state())
    url.searchParams.set('redirect_uri', provider.redirectUrl)
    url.searchParams.set('code_challenge_method', 'S256')
    await provider.redirectToAuthorization(url)
    expect(oauth.open).toHaveBeenCalledWith(url.href)
    await fetch(provider.redirectUrl + '?state=' + provider.state() + '&code=one')
    expect(await provider.authorizationCode()).toBe('one')
    provider.saveTokens({ access_token: 'fake-token', token_type: 'Bearer' })
    expect(readFileSync(join(oauth.dir, readdirSync(oauth.dir)[0]), 'utf8')).not.toContain(
      'fake-token'
    )
    expect(new McpOAuth(s, oauth, false).tokens()?.access_token).toBe('fake-token')
    expect(
      new McpOAuth({ ...s, command: 'https://other.example.org/mcp' }, oauth, false).tokens()
    ).toBeUndefined()
    forgetGrant(s, oauth)
    expect(new McpOAuth(s, oauth, false).tokens()).toBeUndefined()
  } finally {
    provider.close()
  }
})

test('modern HTTP uses discovery, required headers and metadata without a legacy handshake', async () => {
  const methods: string[] = []
  const http = createServer((req, res) => {
    let raw = ''
    req.on('data', (x) => (raw += x))
    req.on('end', () => {
      if (!raw) {
        res.writeHead(405)
        res.end()
        return
      }
      const { id, method, params } = JSON.parse(raw)
      methods.push(method)
      if (
        req.headers['mcp-protocol-version'] !== '2026-07-28' ||
        req.headers['mcp-method'] !== method ||
        params?._meta?.['io.modelcontextprotocol/protocolVersion'] !== '2026-07-28'
      ) {
        res.writeHead(400)
        res.end()
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          id,
          result: {
            resultType: 'complete',
            ttlMs: 0,
            cacheScope: 'private',
            ...(method === 'server/discover'
              ? { supportedVersions: ['2026-07-28'], capabilities: { tools: {} } }
              : { tools: [{ name: 'modern', inputSchema: { type: 'object' } }] })
          }
        })
      )
    })
  })
  http.listen(0, '127.0.0.1')
  await once(http, 'listening')
  try {
    const port = (http.address() as { port: number }).port
    const { runtime } = await setup({
      ...local,
      transport: 'http',
      command: 'http://127.0.0.1:' + port + '/mcp',
      args: [],
      env: []
    })
    const result = await runtime.inspect({ kind: 'inspect', id: 'sample' })
    expect(result.inventory?.tools[0].name).toBe('modern')
    expect(methods).toEqual(['server/discover', 'tools/list'])
  } finally {
    http.closeAllConnections()
    http.close()
  }
})

test.each(['desktop', undefined])(
  'OAuth SDK completes a loopback grant, rotates, reuses and forgets it (client %s)',
  async (clientId) => {
    const origin = 'https://provider.example.org'
    const command = origin + '/mcp'
    const { runtime, store, oauth } = await setup({
      ...local,
      command,
      args: [],
      env: [],
      transport: 'http',
      auth: 'oauth',
      clientId
    })
    const browser = fetch
    let challenge = ''
    let exchanged = false
    let registrations = 0,
      refreshes = 0,
      expectedToken = 'demo-token'
    oauth.open.mockImplementation(async (...args: unknown[]) => {
      const url = new URL(String(args[0]))
      challenge = url.searchParams.get('code_challenge') ?? ''
      const callback = new URL(url.searchParams.get('redirect_uri')!)
      callback.searchParams.set('code', 'demo-code')
      callback.searchParams.set('state', url.searchParams.get('state')!)
      expect((await browser(callback)).ok).toBe(true)
    })
    vi.stubGlobal('fetch', async (input: URL | string, init: RequestInit = {}) => {
      const url = new URL(input)
      if (url.pathname.startsWith('/.well-known/oauth-protected-resource'))
        return Response.json({ resource: command, authorization_servers: [origin] })
      if (url.pathname.startsWith('/.well-known/oauth-authorization-server'))
        return Response.json({
          issuer: origin,
          authorization_endpoint: origin + '/authorize',
          token_endpoint: origin + '/token',
          registration_endpoint: origin + '/register',
          response_types_supported: ['code'],
          code_challenge_methods_supported: ['S256']
        })
      if (url.pathname === '/register') {
        registrations++
        const meta = JSON.parse(String(init.body))
        expect(meta.redirect_uris[0]).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/)
        return Response.json({ ...meta, client_id: 'registered' }, { status: 201 })
      }
      if (url.pathname === '/token') {
        const form = new URLSearchParams(String(init.body))
        expect(form.get('client_id')).toBe(clientId ?? 'registered')
        if (form.get('grant_type') === 'refresh_token') {
          expect(form.get('refresh_token')).toBe('refresh-' + refreshes)
          refreshes++
          return Response.json({
            access_token: 'renewed-' + refreshes,
            refresh_token: 'refresh-' + refreshes,
            token_type: 'Bearer'
          })
        }
        expect(form.get('code')).toBe('demo-code')
        expect(createHash('sha256').update(form.get('code_verifier')!).digest('base64url')).toBe(
          challenge
        )
        exchanged = true
        return Response.json({
          access_token: 'demo-token',
          refresh_token: 'refresh-0',
          token_type: 'Bearer',
          expires_in: 3600
        })
      }
      if (url.href !== command || init.method !== 'POST') return new Response(null, { status: 405 })
      if (new Headers(init.headers).get('authorization') !== 'Bearer ' + expectedToken)
        return new Response(null, {
          status: 401,
          headers: {
            'WWW-Authenticate':
              'Bearer resource_metadata="' + origin + '/.well-known/oauth-protected-resource/mcp"'
          }
        })
      const { id, method } = JSON.parse(String(init.body))
      return Response.json({
        id,
        jsonrpc: '2.0',
        result:
          method === 'server/discover'
            ? { supportedVersions: ['2026-07-28'], capabilities: { tools: {} } }
            : { tools: [{ name: 'demo', inputSchema: { type: 'object' } }] }
      })
    })
    try {
      const id = 'sample'
      await expect(runtime.inspect({ id, kind: 'inspect' })).rejects.toThrow('MCP_AUTH')
      expect((await runtime.inspect({ id, kind: 'authorize' })).inventory?.tools[0].name).toBe(
        'demo'
      )
      expect(exchanged).toBe(true)
      expect((await runtime.inspect({ id, kind: 'inspect' })).inventory?.tools[0].name).toBe('demo')
      for (let i = 1; i <= 2; i++) {
        expectedToken = 'renewed-' + i
        expect((await runtime.inspect({ id, kind: 'inspect' })).inventory?.tools[0].name).toBe(
          'demo'
        )
      }
      expect(refreshes).toBe(2)
      expect(registrations).toBe(clientId ? 0 : 1)
      expect(oauth.open).toHaveBeenCalledTimes(1)
      await store.change({ kind: 'enable', id, on: false })
      await runtime.inspect({ id, kind: 'forget' })
      await store.change({ kind: 'enable', id, on: true })
      await expect(runtime.inspect({ id, kind: 'inspect' })).rejects.toThrow('MCP_AUTH')
    } finally {
      vi.unstubAllGlobals()
    }
  },
  15000
)

test('a live tool result opens its own MCP App only for its mounted session', async () => {
  const { store, runtime } = await setup({ ...local, args: [...local.args, '--ui'] })
  const bridge = new HostBridgeServer(async () => {
    throw Error()
  })
  await bridge.start()
  const client = new Client({ name: 'app-test', version: '1' })
  const { hostKey } = bridge.registerSession()
  const widgets = new WidgetPreview()
  const live = () => true
  try {
    const spec = await store.mount(['sample'], async ([s]) =>
      runtime.bind(bridge, hostKey, dir, s, process.execPath, resolve('resources/agyhost-mcp.mjs'))
    )
    await client.connect(
      new StdioClientTransport({
        command: spec.command,
        args: spec.args,
        env: Object.fromEntries(spec.env.map((e) => [e.name, e.value]))
      })
    )
    await client.listTools()
    await client.callTool({ name: 'get_ticket', arguments: {} })
    const cards = (await runtime.app(hostKey, { kind: 'list' }, widgets, live)).cards!
    expect(cards).toHaveLength(1)
    const action = { kind: 'open', id: cards[0].id } as const
    await expect(runtime.app('other', action, widgets, live)).rejects.toThrow('MCP_APP_DENIED')
    await expect(runtime.app(hostKey, action, widgets, () => false)).rejects.toThrow(
      'MCP_APP_DENIED'
    )
    const { view } = await runtime.app(hostKey, action, widgets, live)
    expect(await widgets.serve(view!.url).text()).toContain('Ticket app')
    expect(JSON.stringify(view!.result)).toContain('TICKET-6043')
    bridge.revokeChild(hostKey, 'sample')
    await expect(runtime.app(hostKey, action, widgets, live)).rejects.toThrow('MCP_APP_DENIED')
  } finally {
    await client.close()
    await bridge.stop()
  }
}, 20000)
