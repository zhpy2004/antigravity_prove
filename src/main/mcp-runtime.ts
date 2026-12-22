import { McpApps, appCapabilities, type AppHost } from './mcp-apps'
import type { WidgetPreview } from './widget-preview'
import type { McpAppAction, McpAppResult } from '../shared/extensions'
import type { Tool } from '@modelcontextprotocol/sdk/types.js'
import { clientInfo, NegotiatedTransport, versionHeaders } from './mcp-transport'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { ResultSchema } from '@modelcontextprotocol/sdk/types.js'
import type { HostBridgeServer } from './bridge/bridge-server'
import type { McpStore } from './mcp-store'
import type { ManagedServer } from '../shared/managed-mcp'
import type { McpServerSpec } from '../shared/types'
import type { InspectAction, InspectResult, McpInspection } from '../shared/extensions'
import { McpOAuth, forgetGrant, type OAuthOptions } from './mcp-oauth'
import { maskText } from './mcp-mask'
import { join, dirname } from 'node:path'
import { createHmac, randomBytes } from 'node:crypto'

// A reference lets the renderer select a redacted URI without receiving its secret values.
const resourceKey = randomBytes(32)

type State = 'connecting' | 'connected' | 'disconnected' | 'error'
const allowed = new Set([
  'tools/list',
  'tools/call',
  'resources/list',
  'resources/read',
  'resources/templates/list',
  'prompts/list',
  'prompts/get',
  'ping'
])
const timeout = 15000
class Connection {
  state: State = 'disconnected'
  private client?: Client
  private http?: StreamableHTTPClientTransport
  private pending?: Promise<Client>
  private closed = false
  private abort = new AbortController()
  private requests = new Map<string | number, AbortController>()
  get signal(): AbortSignal {
    return this.abort.signal
  }
  readonly apps: McpApps
  private acceptsSummary = new Set<string>()
  private resourceUris = new Map<string, string>()
  resourceUri(ref: string): string | undefined {
    return this.resourceUris.get(ref)
  }
  constructor(
    private server: ManagedServer,
    private spec: McpServerSpec,
    private cwd: string,
    private oauth: OAuthOptions,
    private authorize = false
  ) {
    this.apps = new McpApps(server.id, server.disabledTools ?? [])
  }
  async connect(): Promise<Client> {
    if (this.closed) throw new Error('MCP_REVOKED')
    if (this.client && this.state === 'connected') return this.client
    if (!this.pending)
      this.pending = this.start()
        .catch((e) => {
          this.state = 'error'
          throw e
        })
        .finally(() => {
          this.pending = undefined
        })
    return this.pending
  }
  private async start(): Promise<Client> {
    this.state = 'connecting'
    const { server: s, spec } = this
    const provider = s.auth === 'oauth' ? new McpOAuth(s, this.oauth, this.authorize) : undefined
    try {
      if (provider && !this.authorize && !provider.tokens()) throw new Error('MCP_AUTH')
      await provider?.start()
      const http = (): StreamableHTTPClientTransport =>
        new StreamableHTTPClientTransport(new URL(s.command), {
          authProvider: provider,
          requestInit:
            s.auth === 'bearer'
              ? { headers: { Authorization: 'Bearer ' + spec.env[0].value } }
              : undefined,
          fetch: async (input, init) => {
            const u = new URL(input)
            if (
              (u.protocol !== 'https:' && u.origin !== new URL(s.command).origin) ||
              u.username ||
              u.password
            )
              throw new Error('MCP_URL')
            return fetch(input, {
              ...init,
              headers: versionHeaders(init ?? {}),
              redirect: 'manual',
              signal: AbortSignal.any([
                ...(init?.signal ? [init.signal] : []),
                AbortSignal.timeout(165000)
              ])
            })
          }
        })
      const create = (): Client => {
        const client = new Client(clientInfo, { capabilities: appCapabilities })
        this.client = client
        client.onclose = () => {
          if (this.client === client) {
            this.state = 'disconnected'
            this.apps.clear()
          }
        }
        return client
      }
      let client = create()
      const transport =
        s.transport === 'http'
          ? (this.http = http())
          : new StdioClientTransport({
              command: spec.command,
              args: spec.args,
              env: Object.fromEntries(spec.env.map((x) => [x.name, x.value])),
              cwd: this.cwd,
              stderr: 'ignore'
            })
      try {
        await client.connect(new NegotiatedTransport(transport), {
          timeout,
          signal: this.abort.signal
        })
      } catch (e) {
        if (!provider || !this.authorize || !(e instanceof UnauthorizedError) || !this.http) throw e
        const code = await provider.authorizationCode()
        await this.http.finishAuth(code)
        await client.close()
        client = create()
        this.http = http()
        await client.connect(new NegotiatedTransport(this.http), {
          timeout,
          signal: this.abort.signal
        })
      }
      if (this.closed) throw new Error('MCP_REVOKED')
      this.state = 'connected'
      return client
    } catch (e) {
      await this.client?.close().catch(() => {})
      if (e instanceof UnauthorizedError || (e instanceof Error && e.message === 'MCP_AUTH'))
        throw new Error('MCP_AUTH', { cause: e })
      throw new Error('MCP_CONNECT', { cause: e })
    } finally {
      provider?.close()
    }
  }
  cancel(): void {
    this.abort.abort()
    this.abort = new AbortController()
  }
  async close(): Promise<void> {
    this.closed = true
    this.apps.clear()
    this.cancel()
    if (this.http?.sessionId)
      await Promise.race([
        this.http.terminateSession().catch(() => {}),
        new Promise((r) => setTimeout(r, 1500))
      ])
    await this.client?.close().catch(() => {})
    this.state = 'disconnected'
  }
  async dispatch(op: string, envelope: Record<string, unknown>): Promise<unknown> {
    const { id, method, params } = envelope
    if (op === 'cancel' && id === undefined) {
      this.cancel()
      return {}
    }
    if (typeof id !== 'string' && typeof id !== 'number') throw new Error('MCP_ID')
    if (op === 'cancel') {
      this.requests.get(id)?.abort()
      return {}
    }
    if (
      op !== 'request' ||
      this.requests.has(id) ||
      typeof method !== 'string' ||
      !params ||
      typeof params !== 'object' ||
      Array.isArray(params)
    )
      throw new Error('MCP_REQUEST')
    const controller = new AbortController()
    this.requests.set(id, controller)
    try {
      return await this.forward(
        method,
        params as Record<string, unknown>,
        AbortSignal.any([this.abort.signal, controller.signal])
      )
    } finally {
      this.requests.delete(id)
    }
  }
  async forward(
    method: string,
    params: Record<string, unknown>,
    signal = this.abort.signal,
    fromApp = false
  ): Promise<unknown> {
    const client = await this.connect()
    if (signal.aborted || this.closed) throw new Error('MCP_REVOKED')
    if (method === 'initialize') {
      const caps = client.getServerCapabilities()
      return {
        protocolVersion: ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'].includes(
          String(params.protocolVersion)
        )
          ? params.protocolVersion
          : '2025-11-25',
        serverInfo: { name: this.server.id, version: '1.0.0' },
        capabilities: {
          ...(caps?.tools && { tools: {} }),
          ...(caps?.resources && { resources: {} }),
          ...(caps?.prompts && { prompts: {} })
        }
      }
    }
    if (!allowed.has(method)) throw new Error('MCP_METHOD')
    const disabled = this.server.disabledTools ?? []
    if (method === 'tools/call') {
      if (
        typeof params.name !== 'string' ||
        disabled.includes(params.name) ||
        (!fromApp && !this.apps.modelAllowed(params.name))
      )
        throw new Error('MCP_DENIED')
      // agy adds its own display-only summary to tool arguments.
      if (
        !fromApp &&
        !this.acceptsSummary.has(params.name) &&
        params.arguments &&
        typeof params.arguments === 'object'
      )
        delete (params.arguments as Record<string, unknown>).toolSummary
    }
    const result = await client.request({ method, params }, ResultSchema, {
      signal,
      timeout: method === 'tools/call' ? 165000 : timeout
    })
    if (method === 'tools/list' && Array.isArray(result.tools)) {
      result.tools = this.apps.index(result.tools as Tool[], !params.cursor)
      for (const tool of result.tools as Array<{
        name: string
        inputSchema?: { properties?: Record<string, unknown> }
      }>) {
        if (Object.hasOwn(tool.inputSchema?.properties ?? {}, 'toolSummary'))
          this.acceptsSummary.add(tool.name)
        else this.acceptsSummary.delete(tool.name)
      }
    }
    if (
      method === 'tools/call' &&
      !fromApp &&
      typeof params.name === 'string' &&
      !signal.aborted &&
      !this.closed
    )
      this.apps.capture(params.name, params.arguments, result)
    // The original result, including private UI state, stays with the isolated app.
    if (method === 'tools/call' && !fromApp && result._meta) {
      const modelResult = { ...result }
      delete modelResult._meta
      return modelResult
    }
    return result
  }
  async inspect(): Promise<McpInspection> {
    const c = await this.connect()
    const caps = c.getServerCapabilities()
    const result: McpInspection = {
      tools: [],
      resources: [],
      templates: [],
      prompts: [],
      checkedAt: Date.now(),
      version: c.getServerVersion()?.version
    }
    const pages = async (
      get: (cursor?: string) => Promise<{ nextCursor?: string }>
    ): Promise<void> => {
      let cursor: string | undefined
      for (let i = 0; i < 20; i++) {
        cursor = (await get(cursor)).nextCursor
        if (!cursor) return
      }
      throw new Error('MCP_LIMIT')
    }
    if (caps?.tools)
      await pages(async (cursor) => {
        const r = await c.listTools({ cursor }, { timeout })
        for (const t of r.tools)
          result.tools.push({
            name: t.name,
            description: maskText(t.description ?? '').slice(0, 800)
          })
        return r
      })
    if (caps?.resources) {
      await pages(async (cursor) => {
        const r = await c.listResources({ cursor }, { timeout })
        for (const x of r.resources) {
          const uri = maskText(x.uri)
          const ref = createHmac('sha256', resourceKey)
            .update(JSON.stringify([this.server.id, this.server.command, x.uri]))
            .digest('hex')
          this.resourceUris.set(ref, x.uri)
          result.resources.push({ name: maskText(x.name), uri, ...(uri !== x.uri && { ref }) })
        }
        return r
      })
      await pages(async (cursor) => {
        const r = await c.listResourceTemplates({ cursor }, { timeout })
        for (const x of r.resourceTemplates)
          result.templates.push({ name: x.name, uriTemplate: maskText(x.uriTemplate) })
        return r
      }).catch((e) => {
        if (e.code !== -32601) throw e
      })
    }
    if (caps?.prompts)
      await pages(async (cursor) => {
        const r = await c.listPrompts({ cursor }, { timeout })
        for (const x of r.prompts)
          result.prompts.push({
            name: x.name,
            arguments: x.arguments?.map((a) => ({ name: a.name, required: a.required }))
          })
        return r
      })
    return result
  }
}

export class McpRuntime {
  private live = new Map<Connection, { parent: string; server: string }>()
  async app(
    parent: string,
    a: McpAppAction,
    widgets: WidgetPreview,
    allowed: (server: string) => boolean,
    host?: AppHost
  ): Promise<McpAppResult> {
    const entries = [...this.live].filter(
      ([c, info]) => info.parent === parent && c.state === 'connected' && allowed(info.server)
    )
    if (a?.kind === 'list')
      return {
        cards: entries.flatMap(([c]) => c.apps.cards()),
        entries: entries.flatMap(([c]) => c.apps.entries())
      }
    for (const [c, info] of entries) {
      if (!c.apps.owns(a?.id)) continue
      return c.apps.act(
        a,
        widgets,
        (m, p, signal) =>
          c.forward(m, p, signal ? AbortSignal.any([signal, c.signal]) : c.signal, true),
        this.confirm,
        () => this.live.has(c) && c.state === 'connected' && allowed(info.server),
        host
      )
    }
    throw Error('MCP_APP_DENIED')
  }
  constructor(
    private store: McpStore,
    private oauth: OAuthOptions,
    private cwd: string,
    private confirm: (op: string, target: string) => Promise<boolean>
  ) {}
  bind(
    bridge: HostBridgeServer,
    parent: string,
    cwd: string,
    spec: McpServerSpec,
    node: string,
    script: string
  ): McpServerSpec {
    const server = this.store.list().find((x) => x.id === spec.name && x.enabled)
    if (!server) throw new Error('MCP_ID')
    const c = new Connection(server, spec, cwd, this.oauth)
    const grant = bridge.registerChild(parent, spec.name, {
      close: () => {
        this.live.delete(c)
        return c.close()
      },
      status: () => c.state,
      cancel: () => c.cancel(),
      handle: async (_key, method, params) => {
        try {
          return await c.dispatch(method, params)
        } catch {
          throw new Error('MCP_REQUEST')
        }
      }
    })
    this.live.set(c, { parent, server: spec.name })
    return {
      name: spec.name,
      command: node,
      args: [join(dirname(script), 'mcp-forward.mjs')],
      env: [
        { name: 'ELECTRON_RUN_AS_NODE', value: '1' },
        { name: 'AGY_HOST_BRIDGE_URL', value: bridge.url },
        { name: 'AGY_HOST_BRIDGE_TOKEN', value: grant.token },
        { name: 'AGY_HOST_SESSION_KEY', value: grant.hostKey }
      ]
    }
  }
  forget(s: ManagedServer): void {
    if (s.auth === 'oauth') forgetGrant(s, this.oauth)
  }
  /** Check an approved launch before replacing persisted settings. No business calls. */
  async probe(s: ManagedServer, spec: McpServerSpec): Promise<McpInspection> {
    const connection = new Connection(s, spec, this.cwd, this.oauth, false)
    try {
      return await connection.inspect()
    } catch (cause) {
      throw new Error('MCP_CONNECT', { cause })
    } finally {
      await connection.close()
    }
  }
  async inspect(a: InspectAction, valid: () => boolean = () => true): Promise<InspectResult> {
    if (!a || !['inspect', 'authorize', 'forget', 'prompt', 'resource'].includes(a.kind))
      throw new Error('MCP_ID')
    const s = this.store.list().find((x) => x.id === a.id)
    if (!s) throw new Error('MCP_ID')
    if (
      !(await this.confirm(
        a.kind,
        [
          s.id,
          s.command,
          JSON.stringify(s.args),
          a.kind === 'resource' ? maskText(String(a.uri)) : a.kind === 'prompt' ? a.name : ''
        ].join('\n')
      ))
    )
      return {}
    if (!valid()) return {}
    if (a.kind === 'forget') {
      if (s.enabled || s.auth !== 'oauth' || this.store.list().find((x) => x.id === s.id)?.enabled)
        throw new Error('MCP_ID')
      this.forget(s)
      return { text: 'OK' }
    }
    if (
      !s.enabled ||
      JSON.stringify(s) !== JSON.stringify(this.store.list().find((x) => x.id === a.id))
    )
      throw new Error('MCP_ID')
    let error = 'MCP_CONNECT'
    return this.store
      .mount([s.id], async ([spec]) => {
        if (!valid()) return {}
        const c = new Connection(s, spec, this.cwd, this.oauth, a.kind === 'authorize')
        try {
          const inventory = await c.inspect()
          if (a.kind === 'resource') {
            if (
              typeof a.uri !== 'string' ||
              !inventory.resources.some((x) => x.uri === a.uri && x.ref === a.ref)
            )
              throw new Error()
            const uri = a.ref ? c.resourceUri(a.ref) : a.uri
            if (!uri) throw new Error('MCP_ID')
            const r = await c.forward('resources/read', { uri })
            return { text: maskText(JSON.stringify(r, null, 2).slice(0, 64000)) }
          }
          if (a.kind === 'prompt') {
            if (
              !inventory.prompts.some((x) => x.name === a.name) ||
              !a.args ||
              Object.values(a.args).some((v) => typeof v !== 'string') ||
              JSON.stringify(a.args).length > 16384
            )
              throw new Error()
            const r = await c.forward('prompts/get', { name: a.name, arguments: a.args })
            return { text: maskText(JSON.stringify(r, null, 2).slice(0, 64000)) }
          }
          return { inventory }
        } catch (e) {
          if (e instanceof Error && e.message === 'MCP_AUTH') error = 'MCP_AUTH'
          throw e
        } finally {
          await c.close()
        }
      })
      .catch((e) => {
        if (e.message === 'MCP_MOUNT') throw new Error(error, { cause: e })
        throw e
      })
  }
}
