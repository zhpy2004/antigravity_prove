import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import type { AcpClient } from './agy/acp-client'
import type { HostBridgeServer } from './bridge/bridge-server'
import { SYSTEM_PROMPT_APPEND, buildAgyhostServer } from './bridge/system-prompt'
import { FULL_ACCESS, FULL_ACCESS_BASE_MODE, withFullAccess } from './full-access'
import { outcomeFor, permissionKey, rememberable, routePermission } from './permissions'
import type { PromptQueue } from './queue'
import { toPromptBlocks } from './attachments'
import { normalizeCwd } from '../shared/paths'
import type { UsageEntry } from '../shared/usage-summary'
import type { PluginSessionPort } from './plugins/feature-service'

/** PromptResponse.usage keys (Phase 1 measured) copied into the usage log. */
const TOKEN_KEYS = [
  'inputTokens',
  'outputTokens',
  'cachedReadTokens',
  'thoughtTokens',
  'totalTokens'
] as const
import type {
  AcpSessionUpdate,
  AskAnswers,
  Attachment,
  ConfigOption,
  Tier,
  AskQuestion,
  HostEvent,
  ManagerEvent,
  McpServerSpec,
  PermissionOutcome,
  PlanStep,
  PromptResult,
  QueueOp,
  QueuedPrompt,
  RequestPermissionParams,
  SessionInit,
  SessionSummary,
  WrapUpAction
} from '../shared/types'

export type { QueueOp, ManagerEvent }

export interface SessionManagerDeps {
  acp: AcpClient
  bridge: HostBridgeServer
  queue: PromptQueue
  nodeExecPath: string
  mcpScriptPath: string
  /** Optional per-session mode/model memory, re-applied after session/load (session-config.ts). */
  configStore?: {
    get(sessionId: string): Record<string, string> | undefined
    set(sessionId: string, configId: string, value: string): void
  }
  /** Optional sidebar filter + record of sessions this app created (see session-catalog.ts). */
  catalog?: {
    list(raw: SessionSummary[]): SessionSummary[]
    recordOwn(sessionId: string): void
  }
  /** How long ask_choices waits in-turn before deferring (default ASK_WAIT_MS). */
  askWaitMs?: number
  /** One entry per finished turn (usage-log.ts). A failing write never affects the turn. */
  usageLog?: { append(e: UsageEntry): void }
  /** The tier agy reported on session/new or session/load (account page). */
  onTier?: (tier: Tier) => void
  /** Plugin features: prompt snippets and agyhost tools injected per session (feature-service.ts). */
  plugins?: PluginSessionPort
}

/** agy's wording when the subscription quota is used up. */
const QUOTA_ERROR = /RESOURCE_EXHAUSTED|quota reached/i

type AskResult = { answers: AskAnswers } | { cancelled: true }

/**
 * agy 1.5.9 cuts every MCP tool call off after 3 minutes (not configurable; measured
 * 2026-11-27). ask_choices therefore waits 2.5 minutes in-turn; after that the tool returns
 * DEFERRED, the model ends its turn, the card stays open, and a late answer is sent as the
 * user's next message.
 */
export const ASK_WAIT_MS = 150_000
const DEFERRED = {
  deferred: true,
  note:
    'The user has not answered yet. The question stays open in the app. End your turn now ' +
    "without guessing or asking again in text; the user's answer will arrive as their next message."
}

/** The message a late answer is sent as. */
export function formatAskAnswers(questions: AskQuestion[], answers: AskAnswers): string {
  const lines = questions.map((q) => {
    const a = answers[q.question]
    return `- ${q.question} → ${Array.isArray(a) ? a.join(', ') : (a ?? '')}`
  })
  return ['My answers to your earlier question:', ...lines].join('\n')
}

interface SessionState {
  sessionId: string
  cwd: string
  hostKey: string
  running: boolean
  allow: Set<string>
  /** Full-access mode (host-side, see full-access.ts): every permission request is allowed. */
  fullAccess: boolean
  pendingPerms: Map<
    string,
    { params: RequestPermissionParams; resolve: (o: PermissionOutcome) => void }
  >
  pendingAsks: Map<string, (r: AskResult) => void>
  /** Asks whose tool call already returned DEFERRED: still open, answered by a new message. */
  deferredAsks: Map<string, AskQuestion[]>
  sendNowId: string | null
  /** Esc was pressed this turn: never auto-continue the queue, whatever stopReason agy reports. */
  cancelRequested: boolean
  /** The queue item this turn came from, and whether agy has said anything for it yet. */
  fromQueue: QueuedPrompt | null
  sawUpdate: boolean
  /** Current config options (model / thinking / mode), for the usage log. */
  config: ConfigOption[]
  turnStartedAt: number
  turnToolCalls: number
  /** Last usage_update.used seen. */
  contextUsed?: number
  turnQuotaError: boolean
  /** Plugin features on for this session (`<pluginId>.<featureId>` → on); what agy was given. */
  features: Record<string, boolean>
  /** Features changed while busy: reload at turn end, before the queue continues. */
  reloadPending: boolean
}

const RECAP_MAX = 300
const ACTIONS_MAX = 3
const LABEL_MAX = 24

/**
 * Main-process orchestration: one agy process, many sessions. Owns turn state,
 * the host-side prompt queue, permission routing and the agyhost bridge calls.
 * Emits 'event' with a ManagerEvent for the renderer.
 */
/** Order to apply config in: the model changes which thinking levels are offered. */
const CONFIG_ORDER = ['model', 'thought_level', 'mode']
const configOrder = (id: string): number => {
  const i = CONFIG_ORDER.indexOf(id)
  return i < 0 ? CONFIG_ORDER.length : i
}

export class SessionManager extends EventEmitter {
  private sessions = new Map<string, SessionState>()
  private byHostKey = new Map<string, string>() // hostKey → sessionId
  private agentGone = false
  private loads = new Map<string, Promise<SessionInit>>() // in-flight session/load per id
  /** Sessions being reloaded for changed features: messages sent meanwhile are queued. */
  private reloading = new Set<string>()
  private disposed = false
  private readonly onUpdate = (sessionId: string, incoming: AcpSessionUpdate): void => {
    let update = incoming
    const s = this.sessions.get(sessionId)
    if (s) {
      s.sawUpdate = true
      // The union has an open member, so read fields defensively.
      const u = incoming as { sessionUpdate: string; used?: unknown; configOptions?: unknown }
      if (u.sessionUpdate === 'tool_call') s.turnToolCalls++
      else if (u.sessionUpdate === 'usage_update' && typeof u.used === 'number')
        s.contextUsed = u.used
      else if (u.sessionUpdate === 'config_option_update' && Array.isArray(u.configOptions)) {
        s.config = withFullAccess(u.configOptions as ConfigOption[], s.fullAccess)
        update = { ...update, configOptions: s.config } as AcpSessionUpdate
      } else if (u.sessionUpdate === 'current_mode_update') {
        // agy echoes the `auto` we set; for a full-access session that is still full access.
        // Any other mode means agy (or the user) moved on: full access ends.
        const id = (update as { currentModeId?: string }).currentModeId
        if (s.fullAccess && id === FULL_ACCESS_BASE_MODE)
          update = { ...update, currentModeId: FULL_ACCESS } as AcpSessionUpdate
        else if (s.fullAccess && id !== FULL_ACCESS) s.fullAccess = false
      } else if (u.sessionUpdate === 'agent_message_chunk') {
        const text = (incoming as { content?: { text?: unknown } }).content?.text
        if (typeof text === 'string' && QUOTA_ERROR.test(text)) s.turnQuotaError = true
      }
    }
    this.emitEvent({ sessionId, type: 'update', update })
  }
  private readonly onExit = (code: number | null): void => this.onAgentExit(code)

  constructor(private deps: SessionManagerDeps) {
    super()
    deps.acp.on('update', this.onUpdate)
    deps.acp.on('exit', this.onExit)
    deps.acp.onPermissionRequest((p) => this.onPermissionRequest(p))
  }

  /** Before replacing this manager (agent restart): release bridge registrations, answer open cards, go quiet. */
  dispose(): void {
    if (this.disposed) return
    for (const s of this.sessions.values()) this.settlePending(s)
    this.disposed = true
    this.deps.acp.off('update', this.onUpdate)
    this.deps.acp.off('exit', this.onExit)
    for (const hostKey of this.byHostKey.keys()) this.deps.bridge.unregisterSession(hostKey)
    this.byHostKey.clear()
    this.sessions.clear()
  }

  // ---- sessions ----

  /** `initialFeatures`: the welcome page's plugin toggles, used where nothing is stored yet. */
  async newSession(cwd: string, initialFeatures?: Record<string, boolean>): Promise<SessionInit> {
    const features = this.deps.plugins?.resolve(null, initialFeatures) ?? {}
    const { hostKey, spec, systemPrompt } = this.prepareHost(features)
    try {
      const init = await this.deps.acp.newSession(cwd, [spec], systemPrompt)
      this.track(init.sessionId, cwd, hostKey, undefined, features)
      this.rememberFeatures(init.sessionId, features)
      const configOptions = withFullAccess(init.configOptions, false)
      this.state(init.sessionId).config = configOptions
      this.noteTier(init)
      try {
        this.deps.catalog?.recordOwn(init.sessionId)
      } catch {
        /* only affects whether it is listed after a restart */
      }
      return { ...init, configOptions }
    } catch (e) {
      this.deps.bridge.unregisterSession(hostKey)
      throw e
    }
  }

  /** Concurrent loads of one session share a single session/load (agy rejects a second one). */
  loadSession(sessionId: string, cwd: string): Promise<SessionInit> {
    const inFlight = this.loads.get(sessionId)
    if (inFlight) return inFlight
    const p = this.doLoadSession(sessionId, cwd).finally(() => this.loads.delete(sessionId))
    this.loads.set(sessionId, p)
    return p
  }

  private async doLoadSession(sessionId: string, cwd: string): Promise<SessionInit> {
    const prev = this.sessions.get(sessionId)
    // Reloading would drop the open turn's resolvers and leave agy waiting forever.
    if (prev && (prev.running || prev.pendingPerms.size > 0 || prev.pendingAsks.size > 0)) {
      throw new Error('Session is busy: stop the current turn before reloading it')
    }
    const features = this.deps.plugins?.resolve(sessionId) ?? {}
    const { hostKey, spec, systemPrompt } = this.prepareHost(features)
    // Track before the call: agy replays history as session/update while load is in flight.
    this.track(sessionId, cwd, hostKey, prev, features)
    try {
      const init = await this.reapplyConfig(
        await this.deps.acp.loadSession(sessionId, cwd, [spec], systemPrompt)
      )
      const tracked = this.sessions.get(sessionId)
      const configOptions = withFullAccess(init.configOptions, tracked?.fullAccess === true)
      if (tracked) tracked.config = configOptions
      this.noteTier(init)
      if (prev) {
        // Only now retire the old agyhost registration.
        this.byHostKey.delete(prev.hostKey)
        this.deps.bridge.unregisterSession(prev.hostKey)
      }
      this.emitQueue(sessionId)
      return { ...init, configOptions }
    } catch (e) {
      this.deps.bridge.unregisterSession(hostKey)
      this.byHostKey.delete(hostKey)
      if (prev) this.sessions.set(sessionId, prev)
      else this.sessions.delete(sessionId)
      throw e
    }
  }

  /**
   * Reload so agy gets the session's current plugin features (store them first). Busy (turn
   * running, approval or ask open): remembered and done at turn end, before the queue
   * continues → 'deferred'. Otherwise reloads now → 'reloaded'; rejects if the load fails.
   */
  async reloadSession(sessionId: string): Promise<'reloaded' | 'deferred'> {
    // A queue already waiting on an idle session was held by the user (Esc, a failed turn or
    // reload): a feature switch must not send it. Only messages sent during the reload go on.
    const held = new Set(this.deps.queue.list(sessionId).map((q) => q.id))
    const r = await this.reloadWhenIdle(sessionId)
    if (r === 'reloaded') {
      const head = this.deps.queue.list(sessionId)[0]
      this.continueAfterReload(sessionId, null, head !== undefined && !held.has(head.id))
    }
    return r
  }

  /** Ids of all loaded sessions. */
  loadedIds(): string[] {
    return [...this.sessions.keys()]
  }

  /** The folders of all loaded sessions. */
  loadedCwds(): string[] {
    return [...this.sessions.values()].map((x) => x.cwd)
  }

  /** The folder a loaded session runs in; null when it is not loaded. */
  cwdOf(sessionId: string): string | null {
    return this.sessions.get(sessionId)?.cwd ?? null
  }

  /** Whether the session is loaded (tracked) in this process. */
  isLoaded(sessionId: string): boolean {
    return this.sessions.has(sessionId)
  }

  /** Whether a turn is in progress in the session. */
  isRunning(sessionId: string): boolean {
    return this.sessions.get(sessionId)?.running === true
  }

  async listSessions(): Promise<SessionSummary[]> {
    const raw = await this.deps.acp.listSessions()
    return this.deps.catalog ? this.deps.catalog.list(raw) : raw
  }

  /** Returns agy's updated option list (a model switch changes the thinking levels). */
  async setConfig(
    sessionId: string,
    configId: string,
    value: string
  ): Promise<ConfigOption[] | undefined> {
    // Full access runs on agy's `auto`; the host adds the "allow everything" part.
    const fullAccess = configId === 'mode' ? value === FULL_ACCESS : undefined
    const agyValue = fullAccess ? FULL_ACCESS_BASE_MODE : value
    const options = await this.deps.acp.setConfigOption(sessionId, configId, agyValue)
    const s = this.sessions.get(sessionId)
    if (s && fullAccess !== undefined) s.fullAccess = fullAccess
    const shown = options && withFullAccess(options, s?.fullAccess === true)
    if (s)
      s.config =
        shown ??
        withFullAccess(
          s.config.map((o) => (o.id === configId ? { ...o, currentValue: agyValue } : o)),
          s.fullAccess
        )
    try {
      this.deps.configStore?.set(sessionId, configId, value)
    } catch {
      /* only means the choice is not restored after a reload */
    }
    return shown
  }

  /** agy reports its defaults after session/load; set the user's remembered choices again. */
  private async reapplyConfig(init: SessionInit): Promise<SessionInit> {
    const saved = this.deps.configStore?.get(init.sessionId)
    if (!saved) return init
    let options = init.configOptions
    // Model first: it decides which thinking levels exist. Each answer from agy replaces the
    // list, so a level the new model doesn't offer is skipped instead of refused.
    const ids = Object.keys(saved).sort((a, b) => configOrder(a) - configOrder(b))
    for (const id of ids) {
      const wanted = saved[id]
      const fullAccess = id === 'mode' && wanted === FULL_ACCESS
      const value = fullAccess ? FULL_ACCESS_BASE_MODE : wanted
      const o = options.find((x) => x.id === id)
      if (!o || !o.options.some((x) => x.value === value)) continue
      if (fullAccess) {
        const tracked = this.sessions.get(init.sessionId)
        if (tracked) tracked.fullAccess = true
      }
      if (o.currentValue === value) continue
      try {
        const next = await this.deps.acp.setConfigOption(init.sessionId, id, value)
        options = next ?? options.map((x) => (x.id === id ? { ...x, currentValue: value } : x))
      } catch {
        /* keep agy's value; the pill shows what is really in effect */
      }
    }
    return { ...init, configOptions: options }
  }

  // ---- turns & queue ----

  send(sessionId: string, text: string, attachments?: Attachment[]): 'sent' | 'queued' {
    const s = this.state(sessionId)
    if (s.running || this.agentGone || this.reloading.has(sessionId)) {
      // Never forward to agy while running: it would queue silently and we'd lose control.
      // With agy gone the prompt would fail at once; keep the text until Restart.
      // While reloading, it goes out after the reload (with the new features).
      this.deps.queue.enqueue(sessionId, text, attachments)
      this.emitQueue(sessionId)
      return 'queued'
    }
    this.startTurn(s, text, null, attachments)
    return 'sent'
  }

  cancel(sessionId: string): void {
    const s = this.sessions.get(sessionId)
    if (!s) return
    if (s.running) {
      s.cancelRequested = true
      this.deps.acp.cancel(sessionId)
    }
    this.settlePending(s)
  }

  sendNow(sessionId: string, queueId: string): void {
    const s = this.state(sessionId)
    if (!this.deps.queue.list(sessionId).some((q) => q.id === queueId)) return
    if (this.agentGone) return // stays queued until Restart
    if (s.running) {
      s.sendNowId = queueId
      this.cancel(sessionId)
      return
    }
    if (this.reloading.has(sessionId)) {
      s.sendNowId = queueId // sent once the reload is done
      return
    }
    this.sendQueued(s, queueId)
  }

  queueList(sessionId: string): QueuedPrompt[] {
    return this.deps.queue.list(sessionId)
  }

  queueOp(op: QueueOp): void {
    const sessionId = this.sessionOfQueued(op.id)
    if (op.kind === 'edit') this.deps.queue.edit(op.id, op.text)
    else if (op.kind === 'remove') this.deps.queue.remove(op.id)
    else this.deps.queue.move(op.id, op.toIndex)
    if (sessionId) this.emitQueue(sessionId)
  }

  // ---- user answers ----

  resolvePermission(
    sessionId: string,
    requestKey: string,
    choice: 'allow' | 'deny',
    rememberForSession: boolean
  ): void {
    const s = this.sessions.get(sessionId)
    const pending = s?.pendingPerms.get(requestKey)
    if (!s || !pending) return
    s.pendingPerms.delete(requestKey)
    const tc = pending.params.toolCall
    // A sensitive path (.env, .git, …) is approved for this call only, whatever was ticked.
    if (choice === 'allow' && rememberForSession && rememberable(tc, s.cwd))
      s.allow.add(permissionKey(tc))
    pending.resolve(outcomeFor(pending.params, choice))
    this.emitHost(sessionId, {
      kind: 'permission_resolved',
      requestKey,
      resolution: choice === 'allow' ? 'allowed' : 'denied'
    })
  }

  answerAsk(sessionId: string, askId: string, answers: AskAnswers): void {
    const s = this.sessions.get(sessionId)
    if (!s) return
    const resolve = s.pendingAsks.get(askId)
    if (resolve) {
      s.pendingAsks.delete(askId)
      resolve({ answers })
      this.emitHost(sessionId, { kind: 'ask_resolved', askId, answers })
      return
    }
    const questions = s.deferredAsks.get(askId)
    if (!questions) return
    s.deferredAsks.delete(askId)
    this.emitHost(sessionId, { kind: 'ask_resolved', askId, answers })
    // Queued if a turn is running (or agy is gone), like any other message.
    this.send(sessionId, formatAskAnswers(questions, answers))
  }

  // ---- bridge (agyhost MCP → host) ----

  async handleBridgeCall(
    hostKey: string,
    tool: string,
    args: Record<string, unknown>
  ): Promise<unknown> {
    const sessionId = this.byHostKey.get(hostKey)
    const s = sessionId ? this.sessions.get(sessionId) : undefined
    if (!s) throw new Error('unknown session')
    switch (tool) {
      case 'update_plan': {
        const steps = (Array.isArray(args.items) ? args.items : []) as PlanStep[]
        this.emitHost(s.sessionId, {
          kind: 'plan',
          steps: steps.map((x) => ({ content: String(x.content), status: x.status }))
        })
        return { ok: true }
      }
      case 'wrap_up': {
        const recap = String(args.recap ?? '').slice(0, RECAP_MAX)
        const actions = ((Array.isArray(args.actions) ? args.actions : []) as WrapUpAction[])
          .slice(0, ACTIONS_MAX)
          .map((a) => ({ label: String(a.label).slice(0, LABEL_MAX), prompt: String(a.prompt) }))
        this.emitHost(s.sessionId, { kind: 'wrapup', recap, actions })
        return { ok: true }
      }
      case 'ask_choices': {
        const questions = uniqueQuestions(
          (Array.isArray(args.questions) ? args.questions : []) as AskQuestion[]
        )
        const askId = randomUUID()
        const answered = new Promise<AskResult>((resolve) => s.pendingAsks.set(askId, resolve))
        this.emitHost(s.sessionId, { kind: 'ask', askId, questions })
        let timer: ReturnType<typeof setTimeout> | undefined
        const waited = new Promise<'waited'>((resolve) => {
          timer = setTimeout(() => resolve('waited'), this.deps.askWaitMs ?? ASK_WAIT_MS)
        })
        const first = await Promise.race([answered, waited])
        clearTimeout(timer)
        // Answered or cancelled in the meantime (even right at the deadline): report that.
        if (first !== 'waited' || !s.pendingAsks.has(askId)) return answered
        s.pendingAsks.delete(askId)
        s.deferredAsks.set(askId, questions)
        this.emitHost(s.sessionId, { kind: 'ask_deferred', askId })
        return DEFERRED
      }
      default: {
        const plugins = this.deps.plugins
        if (!plugins?.hasTool(tool)) throw new Error(`unknown tool: ${tool}`)
        // A throwing plugin tool rejects: the bridge answers 500 and agyhost reports isError.
        return plugins.callTool(tool, args, {
          sessionId: s.sessionId,
          cwd: s.cwd,
          features: s.features
        })
      }
    }
  }

  // ---- internals ----

  /** Registers the bridge session and builds the agyhost server + system prompt for `features`. */
  private prepareHost(features: Record<string, boolean>): {
    hostKey: string
    spec: McpServerSpec
    systemPrompt: string
  } {
    const { hostKey, token } = this.deps.bridge.registerSession()
    try {
      const extra = this.deps.plugins?.contributions(features)
      const spec = buildAgyhostServer({
        nodeExecPath: this.deps.nodeExecPath,
        scriptPath: this.deps.mcpScriptPath,
        bridgeUrl: this.deps.bridge.url,
        hostKey,
        token,
        extraTools: extra?.tools
      })
      const systemPrompt = extra?.promptAppend
        ? `${SYSTEM_PROMPT_APPEND}\n\n${extra.promptAppend}`
        : SYSTEM_PROMPT_APPEND
      return { hostKey, spec, systemPrompt }
    } catch (e) {
      this.deps.bridge.unregisterSession(hostKey)
      throw e
    }
  }

  /** Persist what this session was started with, so a later session/load injects the same. */
  private rememberFeatures(sessionId: string, features: Record<string, boolean>): void {
    if (Object.keys(features).length === 0) return
    try {
      this.deps.plugins?.remember(sessionId, features)
    } catch {
      /* only means the choice is not restored after a reload */
    }
  }

  private track(
    sessionId: string,
    cwd: string,
    hostKey: string,
    prev?: SessionState,
    features: Record<string, boolean> = prev?.features ?? {}
  ): void {
    this.sessions.set(sessionId, {
      sessionId,
      cwd,
      hostKey,
      running: false,
      allow: prev?.allow ?? new Set(),
      fullAccess: prev?.fullAccess ?? false,
      pendingPerms: new Map(),
      pendingAsks: new Map(),
      // Deferred asks are answered by a new message, so they stay answerable across a load.
      deferredAsks: prev?.deferredAsks ?? new Map(),
      sendNowId: null,
      cancelRequested: false,
      fromQueue: null,
      sawUpdate: false,
      config: prev?.config ?? [],
      turnStartedAt: 0,
      turnToolCalls: 0,
      turnQuotaError: false,
      features,
      reloadPending: false
    })
    this.byHostKey.set(hostKey, sessionId)
  }

  private state(sessionId: string): SessionState {
    const s = this.sessions.get(sessionId)
    if (!s) throw new Error(`Unknown session: ${sessionId}`)
    return s
  }

  private startTurn(
    s: SessionState,
    text: string,
    fromQueue: QueuedPrompt | null = null,
    attachments: Attachment[] = fromQueue?.attachments ?? []
  ): void {
    s.running = true
    s.cancelRequested = false
    s.fromQueue = fromQueue
    s.sawUpdate = false
    s.turnStartedAt = Date.now()
    s.turnToolCalls = 0
    s.turnQuotaError = false
    const { blocks, missing } = toPromptBlocks(text, attachments)
    this.emitHost(s.sessionId, {
      kind: 'turn_start',
      text,
      ...(attachments.length ? { attachments } : {})
    })
    for (const name of missing)
      this.emitHost(s.sessionId, { kind: 'notice', text: `Attachment not found: ${name}` })
    this.deps.acp.prompt(s.sessionId, attachments.length ? blocks : text).then(
      (result) => this.endTurn(s, result),
      (err: Error) => {
        s.running = false
        s.sendNowId = null
        this.settlePending(s)
        if (err?.message === 'agent exited') {
          // agy died before saying anything about a queued message: it never ran, so keep it.
          if (s.fromQueue && !s.sawUpdate) {
            this.safeQueue(s.sessionId, () => this.deps.queue.unshift(s.fromQueue!))
          }
          return // reported once via 'exit' → agent_exit
        }
        const message = err?.message ?? String(err)
        this.logTurn(s, 'error', QUOTA_ERROR.test(message))
        this.emitHost(s.sessionId, { kind: 'turn_error', message })
      }
    )
  }

  /** Queue writes can fail (file locked); report it instead of an unhandled rejection. */
  private safeQueue<T>(sessionId: string, op: () => T): T | undefined {
    try {
      const r = op()
      this.emitQueue(sessionId)
      return r
    } catch (e) {
      const message = `Queue not saved: ${e instanceof Error ? e.message : String(e)}`
      this.emitHost(sessionId, { kind: 'turn_error', message })
      return undefined
    }
  }

  private noteTier(init: SessionInit): void {
    if (!init.tier) return
    try {
      this.deps.onTier?.(init.tier)
    } catch {
      /* only the account page's "last seen" plan */
    }
  }

  /** Usage log entry for the turn that just ended; never lets a write failure escape. */
  private logTurn(
    s: SessionState,
    stopReason: string,
    quotaError = false,
    usage?: Record<string, number>
  ): void {
    const tokens: Partial<UsageEntry> = {}
    for (const k of TOKEN_KEYS) {
      const v = usage?.[k]
      if (typeof v === 'number' && Number.isFinite(v)) tokens[k] = v
    }
    const name = (id: string): string | undefined => {
      const o = s.config.find((x) => x.id === id)
      return o?.options.find((x) => x.value === o.currentValue)?.name ?? o?.currentValue
    }
    const value = (id: string): string | undefined =>
      s.config.find((x) => x.id === id)?.currentValue
    try {
      this.deps.usageLog?.append({
        at: Date.now(),
        sessionId: s.sessionId,
        ...(name('model') ? { model: name('model') } : {}),
        ...(value('thought_level') ? { thought: value('thought_level') } : {}),
        ...(value('mode') ? { mode: value('mode') } : {}),
        durationMs: Math.max(0, Date.now() - s.turnStartedAt),
        stopReason,
        ...(s.contextUsed !== undefined ? { contextUsed: s.contextUsed } : {}),
        toolCalls: s.turnToolCalls,
        quotaError: quotaError || s.turnQuotaError,
        ...tokens,
        ...(s.cwd ? { cwd: normalizeCwd(s.cwd) } : {})
      })
    } catch {
      /* the log is a convenience; the turn is what matters */
    }
  }

  private endTurn(s: SessionState, result: PromptResult): void {
    this.logTurn(s, result.stopReason, false, result.usage)
    s.running = false
    this.settlePending(s)
    this.emitHost(s.sessionId, { kind: 'turn_end', result })
    if (this.sessions.get(s.sessionId) !== s) return // reloaded meanwhile
    const nowId = s.sendNowId
    s.sendNowId = null
    // After an interrupt the user is in control: don't auto-continue the queue. That also
    // holds when Esc raced a turn that agy finished normally anyway.
    const mayContinue = result.stopReason === 'end_turn' && !s.cancelRequested
    if (s.reloadPending) {
      // Features changed during the turn: reload first, so the next message uses them.
      s.reloadPending = false
      const { sessionId } = s
      this.reloadWhenIdle(sessionId).then(
        (r) => {
          if (r === 'reloaded') this.continueAfterReload(sessionId, nowId, mayContinue)
        },
        () => {
          /* reported as reload/failed; the queue waits for the user */
        }
      )
      return
    }
    this.continueQueue(s, nowId, mayContinue)
  }

  /** Send-now item first; otherwise the next queued message if allowed. */
  private continueQueue(s: SessionState, nowId: string | null, mayContinue: boolean): void {
    if (nowId) {
      this.sendQueued(s, nowId)
      return
    }
    if (!mayContinue) return
    if (this.deps.queue.list(s.sessionId).length === 0) return
    const next = this.safeQueue(s.sessionId, () => this.deps.queue.shift(s.sessionId))
    if (!next) return
    this.startTurn(s, next.text, next)
  }

  /**
   * Reloads now unless busy (then marks it for turn end → 'deferred'). Waits out in-flight
   * loads first: loadSession shares them, and one started earlier has the old features.
   * On failure the stored features go back to what agy really has, and it rethrows.
   */
  private async reloadWhenIdle(sessionId: string): Promise<'reloaded' | 'deferred'> {
    for (let p = this.loads.get(sessionId); p; p = this.loads.get(sessionId))
      await p.catch(() => undefined)
    const s = this.state(sessionId)
    if (s.running || s.pendingPerms.size > 0 || s.pendingAsks.size > 0) {
      s.reloadPending = true
      return 'deferred'
    }
    const live = s.features
    this.reloading.add(sessionId)
    this.emitHost(sessionId, { kind: 'reload', phase: 'start' })
    try {
      const init = await this.loadSession(sessionId, s.cwd)
      this.reloading.delete(sessionId)
      this.emitHost(sessionId, {
        kind: 'reload',
        phase: 'done',
        configOptions: init.configOptions
      })
      // reload/start emptied the view and agy's replay does not bring back host cards:
      // show the still-open "answer later" asks again.
      for (const [askId, questions] of this.sessions.get(sessionId)?.deferredAsks ?? []) {
        this.emitHost(sessionId, { kind: 'ask', askId, questions })
        this.emitHost(sessionId, { kind: 'ask_deferred', askId })
      }
      return 'reloaded'
    } catch (e) {
      this.reloading.delete(sessionId)
      try {
        // Otherwise the failed switch would silently apply on some later load.
        this.deps.plugins?.remember(sessionId, live)
      } catch {
        /* the store is best effort, as in rememberFeatures */
      }
      const message = e instanceof Error ? e.message : String(e)
      this.emitHost(sessionId, { kind: 'reload', phase: 'failed', message })
      throw e
    }
  }

  /** After a successful reload: send what waited for it, unless something else took over. */
  private continueAfterReload(sessionId: string, nowId: string | null, mayContinue: boolean): void {
    const s = this.sessions.get(sessionId)
    if (!s || s.running || this.agentGone) return
    // Another reload started meanwhile: that one continues the queue when it is done.
    if (this.reloading.has(sessionId) || this.loads.has(sessionId)) return
    // A send-now pressed during the reload is the newer request.
    const pick = s.sendNowId ?? nowId
    s.sendNowId = null
    this.continueQueue(s, pick, mayContinue)
  }

  private sendQueued(s: SessionState, queueId: string): void {
    const item = this.deps.queue.list(s.sessionId).find((q) => q.id === queueId)
    if (!item) return
    if (!this.safeQueue(s.sessionId, () => (this.deps.queue.remove(queueId), true))) return
    this.startTurn(s, item.text, item)
  }

  private async onPermissionRequest(p: RequestPermissionParams): Promise<PermissionOutcome> {
    const s = this.sessions.get(p.sessionId)
    const isPluginTool = (tool: string): boolean => this.deps.plugins?.hasTool(tool) === true
    const cwd = s?.cwd ?? null
    const decision = routePermission(
      p,
      s?.allow ?? new Set(),
      s?.fullAccess === true,
      isPluginTool,
      cwd
    )
    if (decision.action === 'auto') {
      if (
        s?.fullAccess &&
        routePermission(p, s.allow, false, isPluginTool, cwd).action !== 'auto'
      ) {
        // Only full access let this through (host UI tools and session-allowed tools stay
        // silent as before). Leave a record: nothing was asked, so show what was allowed.
        const requestKey = randomUUID()
        this.emitHost(p.sessionId, { kind: 'permission', requestKey, params: p })
        this.emitHost(p.sessionId, { kind: 'permission_resolved', requestKey, resolution: 'auto' })
        return decision.outcome
      }
      this.emitHost(p.sessionId, {
        kind: 'permission_resolved',
        requestKey: randomUUID(),
        resolution: 'auto'
      })
      return decision.outcome
    }
    if (!s) return outcomeFor(p, 'cancelled')
    const requestKey = randomUUID()
    const outcome = new Promise<PermissionOutcome>((resolve) =>
      s.pendingPerms.set(requestKey, { params: p, resolve })
    )
    this.emitHost(p.sessionId, { kind: 'permission', requestKey, params: p })
    return outcome
  }

  /** Answer every open approval / ask so agy can finish the turn (Esc, turn end, crash). */
  private settlePending(s: SessionState): void {
    for (const [requestKey, p] of s.pendingPerms) {
      p.resolve(outcomeFor(p.params, 'cancelled'))
      this.emitHost(s.sessionId, {
        kind: 'permission_resolved',
        requestKey,
        resolution: 'cancelled'
      })
    }
    s.pendingPerms.clear()
    for (const [askId, resolve] of s.pendingAsks) {
      resolve({ cancelled: true })
      this.emitHost(s.sessionId, { kind: 'ask_resolved', askId, answers: 'cancelled' })
    }
    s.pendingAsks.clear()
  }

  private onAgentExit(code: number | null): void {
    this.agentGone = true
    for (const s of this.sessions.values()) {
      s.running = false
      s.sendNowId = null
      this.settlePending(s)
      this.emitHost(s.sessionId, { kind: 'agent_exit', code })
    }
  }

  private sessionOfQueued(id: string): string | undefined {
    for (const sid of this.sessions.keys())
      if (this.deps.queue.list(sid).some((q) => q.id === id)) return sid
    return undefined
  }

  private emitQueue(sessionId: string): void {
    this.emitEvent({ sessionId, type: 'queue', items: this.deps.queue.list(sessionId) })
  }

  private emitHost(sessionId: string, event: HostEvent): void {
    this.emitEvent({ sessionId, type: 'host', event })
  }

  private emitEvent(e: ManagerEvent): void {
    if (this.disposed) return
    this.emit('event', e)
  }
}

/** Answers are keyed by question text, so identical texts would collide: suffix repeats. */
export function uniqueQuestions(questions: AskQuestion[]): AskQuestion[] {
  const seen = new Map<string, number>()
  return questions.map((q) => {
    const n = (seen.get(q.question) ?? 0) + 1
    seen.set(q.question, n)
    return n === 1 ? q : { ...q, question: `${q.question} (${n})` }
  })
}
