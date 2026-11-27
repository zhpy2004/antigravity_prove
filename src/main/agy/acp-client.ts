import { EventEmitter } from 'node:events'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { JsonRpcPeer } from './jsonrpc'
import type {
  AcpSessionUpdate,
  ConfigOption,
  McpServerSpec,
  PermissionOutcome,
  PromptResult,
  RequestPermissionParams,
  SessionInit,
  SessionSummary
} from '../../shared/types'

type PermissionHandler = (p: RequestPermissionParams) => Promise<PermissionOutcome>

/**
 * Thin typed wrapper over the ACP methods agy 1.5.9 implements.
 * Events: 'update'(sessionId, AcpSessionUpdate), 'exit'(code | null).
 */
export class AcpClient extends EventEmitter {
  private child: ChildProcess | null = null
  private permissionHandler: PermissionHandler | null = null

  static spawn(cmd: string, args: string[], opts: { cwd?: string } = {}): AcpClient {
    const child = spawn(cmd, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      ...(opts.cwd ? { cwd: opts.cwd } : {})
    })
    const client = new AcpClient(new JsonRpcPeer(child.stdout!, child.stdin!))
    client.child = child
    child.stderr?.resume() // drain; agy logs there
    child.stdin?.on('error', () => {}) // EPIPE after exit is handled by the exit path
    const onGone = (code: number | null): void => {
      client.peer.closeWithError(new Error('agent exited'))
      client.emit('exit', code)
    }
    let gone = false
    child.on('exit', (code) => {
      if (!gone) {
        gone = true
        onGone(code)
      }
    })
    child.on('error', () => {
      if (!gone) {
        gone = true
        onGone(null)
      }
    })
    return client
  }

  constructor(private peer: JsonRpcPeer) {
    super()
    peer.onNotification((method, params) => {
      if (method === 'session/update' && params?.sessionId && params.update) {
        this.emit('update', params.sessionId as string, params.update as AcpSessionUpdate)
      }
    })
    peer.onRequest(async (method, params) => {
      if (method === 'session/request_permission') {
        if (!this.permissionHandler) return { outcome: { outcome: 'cancelled' } }
        return this.permissionHandler(params as RequestPermissionParams)
      }
      throw new Error(`Method not found: ${method}`)
    })
  }

  onPermissionRequest(h: PermissionHandler): void {
    this.permissionHandler = h
  }

  async initialize(): Promise<void> {
    // Phase 1 #5: agy never calls fs/* or terminal/*, so we declare neither.
    await this.peer.request('initialize', {
      protocolVersion: 1,
      clientCapabilities: {},
      clientInfo: { name: 'antigravity-desktop', version: '0.1.0' }
    })
  }

  async newSession(
    cwd: string,
    mcpServers: McpServerSpec[],
    systemPromptAppend: string
  ): Promise<SessionInit> {
    const r = await this.peer.request<WireInit>('session/new', {
      cwd,
      mcpServers,
      _meta: metaFor(systemPromptAppend)
    })
    return toInit(r)
  }

  async loadSession(
    sessionId: string,
    cwd: string,
    mcpServers: McpServerSpec[],
    systemPromptAppend: string
  ): Promise<SessionInit> {
    const r = await this.peer.request<WireInit>('session/load', {
      sessionId,
      cwd,
      mcpServers,
      _meta: metaFor(systemPromptAppend)
    })
    return toInit({ ...r, sessionId: r?.sessionId ?? sessionId })
  }

  async listSessions(): Promise<SessionSummary[]> {
    const r = await this.peer.request<{ sessions?: SessionSummary[] }>('session/list', {})
    return (r?.sessions ?? []).map((s) => ({
      sessionId: s.sessionId,
      ...(s.title !== undefined ? { title: s.title } : {}),
      ...(s.cwd !== undefined ? { cwd: s.cwd } : {}),
      ...(s.updatedAt !== undefined ? { updatedAt: s.updatedAt } : {})
    }))
  }

  prompt(sessionId: string, text: string): Promise<PromptResult> {
    return this.peer.request<PromptResult>('session/prompt', {
      sessionId,
      prompt: [{ type: 'text', text }]
    })
  }

  cancel(sessionId: string): void {
    this.peer.notify('session/cancel', { sessionId })
  }

  /**
   * agy answers with the full updated option list. It matters: switching the model changes
   * which thinking levels exist. Undefined if agy sent none.
   */
  async setConfigOption(
    sessionId: string,
    configId: string,
    value: string
  ): Promise<ConfigOption[] | undefined> {
    const r = await this.peer.request<{ configOptions?: unknown } | null>(
      'session/set_config_option',
      { sessionId, configId, value }
    )
    return Array.isArray(r?.configOptions) ? (r.configOptions as ConfigOption[]) : undefined
  }

  async closeSession(sessionId: string): Promise<void> {
    await this.peer.request('session/close', { sessionId })
  }

  dispose(): void {
    this.peer.closeWithError(new Error('agent exited'))
    const child = this.child
    if (!child || child.exitCode !== null || child.signalCode !== null) return
    if (process.platform === 'win32' && child.pid) {
      // child.kill() only ends agy.exe itself; its per-session `--worker` processes would
      // survive. taskkill /T ends the whole tree (sync so it also completes during quit).
      const r = spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        windowsHide: true
      })
      if (r.status === 0) return
    }
    child.kill()
  }
}

function metaFor(append: string): { antigravity: { systemPrompt: { append: string } } } {
  return { antigravity: { systemPrompt: { append } } }
}

interface WireInit {
  sessionId: string
  configOptions?: ConfigOption[]
  _meta?: { antigravity?: { tier?: { name?: unknown } } }
}

function toInit(r: WireInit): SessionInit {
  const tierName = r?._meta?.antigravity?.tier?.name
  return {
    sessionId: r.sessionId,
    configOptions: (r.configOptions ?? []) as ConfigOption[],
    ...(typeof tierName === 'string' ? { tierName } : {})
  }
}
