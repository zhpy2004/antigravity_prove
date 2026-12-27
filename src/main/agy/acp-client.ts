import { EventEmitter } from 'node:events'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { JsonRpcPeer } from './jsonrpc'
import { normalizeAdditionalDirectories } from '../workspace-scope-store'
import type {
  AcpSessionUpdate,
  AgentInfo,
  ConfigOption,
  McpServerSpec,
  PermissionOutcome,
  PromptBlock,
  PromptResult,
  RequestPermissionParams,
  SessionInit,
  SessionSummary
} from '../../shared/types'

type PermissionHandler = (p: RequestPermissionParams) => Promise<PermissionOutcome>

/**
 * True only when agy reports the session's worker is gone (`Session not found: <sessionId>`).
 * Excludes mismatched IDs and `belongs to another app` errors.
 */
export function isWorkerSessionNotFound(err: unknown, sessionId: string): boolean {
  if (!sessionId || !(err instanceof Error)) return false
  return err.message.trim() === `Session not found: ${sessionId}`
}

/**
 * Thin typed wrapper over the ACP methods agy 1.5.9 implements.
 * Events: 'update'(sessionId, AcpSessionUpdate), 'exit'(code | null).
 */
export class AcpClient extends EventEmitter {
  private child: ChildProcess | null = null
  private loadSupported = false
  private closeSupported = false
  private resumeSupported = false
  private additionalDirectoriesSupported = false
  private forkSupported = false
  private audioPromptSupported = false
  get canCloseSession(): boolean {
    return this.closeSupported
  }
  get canLoadSession(): boolean {
    return this.loadSupported
  }
  get canResumeSession(): boolean {
    return this.resumeSupported
  }
  get canAdditionalDirectories(): boolean {
    return this.additionalDirectoriesSupported
  }
  get canForkSession(): boolean {
    return this.forkSupported
  }
  get canPromptAudio(): boolean {
    return this.audioPromptSupported
  }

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

  async initialize(): Promise<AgentInfo> {
    // Phase 1 #5: agy never calls fs/* or terminal/*, so we declare neither.
    const r = await this.peer.request<WireInitialize | null>('initialize', {
      protocolVersion: 1,
      clientCapabilities: {},
      clientInfo: { name: 'antigravity-desktop', version: '0.1.0' }
    })
    const info = toAgentInfo(r)
    this.loadSupported = info.canLoadSession === true
    this.audioPromptSupported = info.promptCapabilities.audio === true
    this.closeSupported = isCapObject(r?.agentCapabilities?.sessionCapabilities?.close)
    this.resumeSupported = info.canResumeSession === true
    this.additionalDirectoriesSupported = info.canAdditionalDirectories === true
    this.forkSupported = info.canForkSession === true
    return info
  }

  /**
   * Logs agy out on this whole machine (every agy client shares the login). agy ignores the
   * params and acts at once, so call it only after the user confirmed (incident 2026-11-27).
   */
  async logout(): Promise<void> {
    await this.peer.request('logout', {})
  }

  /** Starts agy's own sign-in for one of `AgentInfo.authMethods`. */
  async authenticate(methodId: string): Promise<void> {
    await this.peer.request('authenticate', { methodId })
  }

  private additionalDirsParam(
    cwd: string,
    additionalDirectories?: readonly string[]
  ): { additionalDirectories?: string[] } {
    if (!this.canAdditionalDirectories) return {}
    const dirs = normalizeAdditionalDirectories(cwd, additionalDirectories)
    return dirs.length > 0 ? { additionalDirectories: dirs } : {}
  }

  async newSession(
    cwd: string,
    mcpServers: McpServerSpec[],
    systemPromptAppend: string,
    additionalDirectories?: readonly string[]
  ): Promise<SessionInit> {
    const r = await this.peer.request<WireInit>('session/new', {
      cwd,
      mcpServers,
      ...this.additionalDirsParam(cwd, additionalDirectories),
      _meta: metaFor(systemPromptAppend)
    })
    return toInit(r)
  }

  async loadSession(
    sessionId: string,
    cwd: string,
    mcpServers: McpServerSpec[],
    systemPromptAppend: string,
    additionalDirectories?: readonly string[]
  ): Promise<SessionInit> {
    if (!this.canLoadSession) throw new Error('MCP_NO_LOAD')
    const r = await this.peer.request<WireInit>('session/load', {
      sessionId,
      cwd,
      mcpServers,
      ...this.additionalDirsParam(cwd, additionalDirectories),
      _meta: metaFor(systemPromptAppend)
    })
    return toInit({ ...r, sessionId: r?.sessionId ?? sessionId })
  }

  async resumeSession(
    sessionId: string,
    cwd: string,
    mcpServers: McpServerSpec[],
    systemPromptAppend: string,
    additionalDirectories?: readonly string[]
  ): Promise<SessionInit> {
    if (!this.canResumeSession) throw new Error('SESSION_NO_RESUME')
    const r = await this.peer.request<WireInit>('session/resume', {
      sessionId,
      cwd,
      mcpServers,
      ...this.additionalDirsParam(cwd, additionalDirectories),
      _meta: metaFor(systemPromptAppend)
    })
    return toInit({ ...r, sessionId: r?.sessionId ?? sessionId })
  }

  async forkSession(
    sessionId: string,
    cwd: string,
    mcpServers: McpServerSpec[],
    systemPromptAppend: string,
    additionalDirectories?: readonly string[]
  ): Promise<SessionInit> {
    if (!this.canForkSession) throw new Error('SESSION_NO_FORK')
    const r = await this.peer.request<WireInit>('session/fork', {
      sessionId,
      cwd,
      mcpServers,
      ...this.additionalDirsParam(cwd, additionalDirectories),
      _meta: metaFor(systemPromptAppend)
    })
    return toInit(r)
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

  /** A plain string is sent as one text block. */
  prompt(sessionId: string, content: string | PromptBlock[]): Promise<PromptResult> {
    return this.peer.request<PromptResult>('session/prompt', {
      sessionId,
      prompt: typeof content === 'string' ? [{ type: 'text', text: content }] : content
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
  _meta?: { antigravity?: { tier?: { name?: unknown; id?: unknown; upgradeUri?: unknown } } }
}

function toInit(r: WireInit): SessionInit {
  const t = r?._meta?.antigravity?.tier
  const tier =
    t && typeof t.name === 'string'
      ? {
          name: t.name,
          ...(typeof t.id === 'string' ? { id: t.id } : {}),
          ...(typeof t.upgradeUri === 'string' ? { upgradeUri: t.upgradeUri } : {})
        }
      : undefined
  return {
    sessionId: r.sessionId,
    configOptions: (r.configOptions ?? []) as ConfigOption[],
    ...(tier ? { tierName: tier.name, tier } : {})
  }
}

function isCapObject(v: unknown): boolean {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

interface WireInitialize {
  agentCapabilities?: {
    loadSession?: unknown
    sessionCapabilities?: {
      close?: unknown
      resume?: unknown
      additionalDirectories?: unknown
      fork?: unknown
    }
    promptCapabilities?: { image?: unknown; audio?: unknown; embeddedContext?: unknown }
    auth?: { logout?: unknown }
  }
  agentInfo?: { name?: unknown; version?: unknown }
  authMethods?: unknown
}

/** Missing fields get safe defaults: no images, no logout, no login methods. */
function toAgentInfo(r: WireInitialize | null): AgentInfo {
  const caps = r?.agentCapabilities
  const sessionCaps = caps?.sessionCapabilities
  const methods = Array.isArray(r?.authMethods) ? r.authMethods : []
  return {
    ...(typeof r?.agentInfo?.name === 'string' ? { name: r.agentInfo.name } : {}),
    ...(typeof r?.agentInfo?.version === 'string' ? { version: r.agentInfo.version } : {}),
    authMethods: methods
      .filter(
        (m): m is { id: string; name: string; description?: unknown } =>
          typeof m?.id === 'string' && typeof m?.name === 'string'
      )
      .map((m) => ({
        id: m.id,
        name: m.name,
        ...(typeof m.description === 'string' ? { description: m.description } : {})
      })),
    promptCapabilities: {
      image: caps?.promptCapabilities?.image === true,
      audio: caps?.promptCapabilities?.audio === true,
      embeddedContext: caps?.promptCapabilities?.embeddedContext === true
    },
    canLoadSession: caps?.loadSession === true,
    canResumeSession: isCapObject(sessionCaps?.resume),
    canAdditionalDirectories: isCapObject(sessionCaps?.additionalDirectories),
    canForkSession: isCapObject(sessionCaps?.fork),
    canLogout: !!caps?.auth?.logout
  }
}
