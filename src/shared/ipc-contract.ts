import type { WorkState, WorkAction } from './work'
import type { DevAction, DevEvent, DevSnapshot } from './dev-workspace'
import type {
  McpAppAction,
  McpAppResult,
  ExtensionAction,
  ExtensionResult,
  InspectAction,
  InspectResult
} from './extensions'
import type { ManagedServer, McpChange, McpChangeResult, McpMount } from './managed-mcp'
import type { AgyCliCommand, AgyCliResult } from './agy-cli-data'
import type { AppSettings, SettingsPatch } from './app-settings'
import type { UsageSnapshot } from './usage-snapshot'
import type { UsageEntry } from './usage-summary'
import type {
  BranchList,
  ChangesSummary,
  DiffRequest,
  DiffResult,
  GhStatus,
  PrInfo,
  RepoState,
  WorktreeStep
} from './git-types'
import type { PluginInfo, SessionFeatureInfo } from './plugin-api'
import type { ActivityDetail, ActivitySnapshot } from './activity'
import type {
  AgentInfo,
  AgyUpgradeInfo,
  AgyVersionNotice,
  AskAnswers,
  Attachment,
  ConfigOption,
  ConversationLabels,
  ManagerEvent,
  QueueOp,
  QueuedPrompt,
  RuntimeCatalog,
  SessionInit,
  ForkResult,
  SessionSummary,
  TranscriptSnapshot
} from './types'

export type CatalogSurface = 'welcome' | 'settings' | 'session'

export type AccountQuotaRefreshState = 'idle' | 'refreshing' | 'error'

export interface RefreshCatalogResult {
  catalog: RuntimeCatalog | null
  usage: AgyCliResult
  ok: boolean
}

export const IPC = { invoke: 'agy:invoke', event: 'agy:event', host: 'agy:host' } as const

/** App-wide pushes from the main process (not tied to one session). */
export type HostBroadcast =
  | { type: 'settings'; settings: AppSettings }
  | { type: 'cli'; result: AgyCliResult }
  | { type: 'quota-refresh'; state: AccountQuotaRefreshState }
  | { type: 'agent'; info: AgentInfo | null; loggedOut: boolean }
  /** Updated shared Runtime Catalog (options, tier, commands, fetchedAt). */
  | { type: 'catalog'; catalog: RuntimeCatalog }
  /** Confirmed agy Core upgrade waiting for manual reload while sessions are open/active. */
  | { type: 'upgrade'; upgrade: AgyUpgradeInfo | null }
  /** One-time notice for a previously unseen strictly newer agy Core version. */
  | { type: 'version-notice'; notice: AgyVersionNotice | null }
  /** A system notification was clicked: bring that session to front. */
  | { type: 'activate'; sessionId: string }
  /** Updated list of session IDs currently loaded in agy Core memory. */
  | { type: 'loaded'; ids: string[] }
  /** Google login in its own window: waiting, then done / failed (window closed) / timeout. */
  | { type: 'login'; state: 'waiting' | 'done' | 'failed' | 'timeout' }
  /** The agent created a PR in this session; it is bound to the session and branch. */
  | { type: 'pr'; sessionId: string; pr: PrInfo }
  /** Archive state changed: the sidebar re-reads the session list. */
  | { type: 'sessions' }
  /** A plugin's own push (its main side called `host.broadcast`). */
  | { type: 'plugin'; pluginId: string; event: string; data?: unknown }
  /** The plugin list or a plugin's on/off state changed: re-read `pluginList`. */
  | { type: 'plugins' }
  | DevEvent
  | { type: 'work-open'; init: SessionInit; cwd: string }
  | { type: 'work-change'; sessionId: string }
  | { type: 'work-title'; sessionId: string; title: string }
  | { type: 'activity'; sessionId: string }
  | { type: 'mcp' }
  | { type: 'extensions-changed' }
  /** Progress of a worktree being created for a new session. */
  | {
      type: 'worktree'
      id: string
      step: WorktreeStep
      state: 'running' | 'done' | 'failed' | 'cancelled'
      error?: string
      truncated?: boolean
    }

/** Resolved by the main process, without reading file contents or converting Office documents. */
export type PreviewEntry = { kind: 'file' | 'directory'; path: string }
export type PreviewPathInfo =
  PreviewEntry | { kind: 'error'; reason: 'denied' | 'unsupported' | 'unavailable' }

export type FilePreview =
  | { kind: 'directory'; path: string; parent: string | null; entries: PreviewEntry[] }
  | { kind: 'text' | 'markdown'; text: string }
  | { kind: 'image'; url: string }
  | { kind: 'pdf'; data: Uint8Array }
  | {
      kind: 'error'
      reason:
        | 'denied'
        | 'tooLarge'
        | 'unsupported'
        | 'unavailable'
        | 'officeMissing'
        | 'officeBusy'
        | 'documentFailed'
    }

export type AgyMethod =
  | 'newSession'
  | 'forkSession'
  | 'loadSession'
  | 'resumeSession'
  | 'setAdditionalDirectories'
  | 'sessionSnapshot'
  | 'closeSession'
  | 'loadedIds'
  | 'changeConversation'
  | 'listSessions'
  | 'send'
  | 'cancel'
  | 'sendNow'
  | 'resolvePermission'
  | 'answerAsk'
  | 'setConfig'
  | 'queueOp'
  | 'queueList'
  | 'pickFolder'
  | 'restartAgent'
  | 'getSettings'
  | 'updateSettings'
  | 'agentInfo'
  | 'agyCli'
  | 'agyChangelog'
  | 'usageLog'
  | 'usageSnapshots'
  | 'logout'
  | 'authenticate'
  | 'openExternal'
  | 'authSelected'
  | 'appInfo'
  | 'runtimeCatalog'
  | 'refreshRuntimeCatalog'
  | 'refreshAccountQuota'
  | 'setCatalogSurface'
  | 'agyUpgradeState'
  | 'acknowledgeAgyVersion'
  | 'saveAttachment'
  | 'pickFiles'
  | 'searchFiles'
  | 'loginWithGoogle'
  | 'gitChanges'
  | 'gitDiff'
  | 'gitBranches'
  | 'gitSetCompare'
  | 'gitPr'
  | 'openCompare'
  | 'revealPath'
  | 'openPath'
  | 'previewPathInfo'
  | 'explorePath'
  | 'previewFile'
  | 'widgetPreview'
  | 'mcpApp'
  | 'archiveSession'
  | 'unarchiveSession'
  | 'repoInfo'
  | 'createWorktree'
  | 'cancelWorktree'
  | 'attachWorktreeSession'
  | 'pluginList'
  | 'setPluginEnabled'
  | 'pluginCall'
  | 'sessionFeatures'
  | 'setSessionFeature'
  | 'dev'
  | 'work'
  | 'extension'
  | 'inspectMcp'
  | 'managedMcp'
  | 'changeMcp'
  | 'sessionMcp'
  | 'setSessionMcp'
  | 'activityList'
  | 'activityDetail'
  | 'activityWatch'
  | 'activityClear'

const METHODS: ReadonlySet<string> = new Set<AgyMethod>([
  'newSession',
  'forkSession',
  'loadSession',
  'resumeSession',
  'setAdditionalDirectories',
  'sessionSnapshot',
  'closeSession',
  'loadedIds',
  'changeConversation',
  'listSessions',
  'send',
  'cancel',
  'sendNow',
  'resolvePermission',
  'answerAsk',
  'setConfig',
  'queueOp',
  'queueList',
  'pickFolder',
  'restartAgent',
  'getSettings',
  'updateSettings',
  'agentInfo',
  'agyCli',
  'agyChangelog',
  'usageLog',
  'usageSnapshots',
  'logout',
  'authenticate',
  'openExternal',
  'authSelected',
  'appInfo',
  'runtimeCatalog',
  'refreshRuntimeCatalog',
  'refreshAccountQuota',
  'setCatalogSurface',
  'agyUpgradeState',
  'acknowledgeAgyVersion',
  'saveAttachment',
  'pickFiles',
  'searchFiles',
  'loginWithGoogle',
  'gitChanges',
  'gitDiff',
  'gitBranches',
  'gitSetCompare',
  'gitPr',
  'openCompare',
  'revealPath',
  'openPath',
  'previewPathInfo',
  'explorePath',
  'previewFile',
  'widgetPreview',
  'mcpApp',
  'archiveSession',
  'unarchiveSession',
  'repoInfo',
  'createWorktree',
  'cancelWorktree',
  'attachWorktreeSession',
  'pluginList',
  'setPluginEnabled',
  'pluginCall',
  'sessionFeatures',
  'setSessionFeature',
  'dev',
  'work',
  'extension',
  'inspectMcp',
  'managedMcp',
  'changeMcp',
  'sessionMcp',
  'setSessionMcp',
  'activityList',
  'activityDetail',
  'activityWatch',
  'activityClear'
])

/** The main process dispatches only these names, so the renderer can't reach arbitrary properties. */
export function isAgyMethod(x: unknown): x is AgyMethod {
  return typeof x === 'string' && METHODS.has(x)
}

export interface AgyApi {
  /** `features`: the welcome page's plugin toggles for the new session (feature key → on). */
  newSession(
    cwd: string,
    features?: Record<string, boolean>,
    additionalDirectories?: string[]
  ): Promise<SessionInit>
  forkSession(
    parent: string,
    turn: number | null,
    name: string,
    opts?: { mode?: 'auto' | 'excerpt'; worktree?: boolean }
  ): Promise<ForkResult>
  loadSession(id: string, cwd: string): Promise<SessionInit>
  resumeSession(id: string, cwd: string): Promise<SessionInit>
  setAdditionalDirectories(id: string, dirs: string[]): Promise<'reloaded' | 'deferred'>
  sessionSnapshot(id: string): Promise<TranscriptSnapshot | null>
  /** Closes an idle loaded session worker without deleting or archiving the conversation. */
  closeSession(sessionId: string): Promise<void>
  /** Returns IDs of sessions currently loaded in agy Core memory. */
  loadedIds(): Promise<string[]>
  changeConversation(sessionId: string, labels: ConversationLabels): Promise<ConversationLabels>
  listSessions(): Promise<SessionSummary[]>
  send(
    id: string,
    text: string,
    attachments?: Attachment[],
    interrupt?: boolean
  ): Promise<'sent' | 'queued'>
  cancel(id: string): Promise<void>
  sendNow(id: string, queueId: string): Promise<void>
  resolvePermission(
    id: string,
    requestKey: string,
    choice: 'allow' | 'deny' | 'cancelled',
    remember: boolean
  ): Promise<void>
  answerAsk(id: string, askId: string, answers: AskAnswers): Promise<void>
  /** agy's updated option list, when it sends one. */
  setConfig(id: string, configId: string, value: string): Promise<ConfigOption[] | undefined>
  queueOp(op: QueueOp): Promise<void>
  queueList(id: string): Promise<QueuedPrompt[]>
  pickFolder(): Promise<string | null>
  restartAgent(): Promise<void>
  onEvent(cb: (e: ManagerEvent) => void): () => void
  getSettings(): Promise<AppSettings>
  updateSettings(patch: SettingsPatch): Promise<AppSettings>
  agentInfo(): Promise<{ info: AgentInfo | null; loggedOut: boolean }>
  /** agy's read-only slash commands (no agent turn, no quota). */
  agyCli(cmd: AgyCliCommand, force?: boolean): Promise<AgyCliResult>
  agyChangelog(): Promise<string>
  /** The app's own turn log for the last `days` days. */
  usageLog(days: number): Promise<UsageEntry[]>
  /** Local /usage snapshots of the last `days` days, oldest first (quota trend). */
  usageSnapshots(days: number): Promise<UsageSnapshot[]>
  /** Logs agy out on this machine — call only after the user confirmed. */
  logout(): Promise<void>
  authenticate(methodId: string): Promise<void>
  /** https only. */
  openExternal(url: string): Promise<void>
  /** agy's configured login method id (from its settings.json), or null. */
  authSelected(): Promise<string | null>
  appInfo(): Promise<{ appVersion: string; agyPath: string }>
  runtimeCatalog(): Promise<RuntimeCatalog | null>
  /** Forces a fresh ACP Runtime Catalog probe (decoupled from Account Quota). */
  refreshRuntimeCatalog(): Promise<RefreshCatalogResult>
  /** Refreshes Account Quota via the warm ACP /usage fast path (with JSON CLI fallback). */
  refreshAccountQuota(force?: boolean): Promise<AgyCliResult>
  setCatalogSurface(surface: CatalogSurface): Promise<void>
  agyUpgradeState(): Promise<{
    upgrade: AgyUpgradeInfo | null
    versionNotice: AgyVersionNotice | null
  }>
  acknowledgeAgyVersion(version: string): Promise<void>
  /** Stores pasted bytes (base64) as a file for a message attachment. */
  saveAttachment(name: string, mimeType: string, base64: string): Promise<Attachment>
  /** Native multi-file picker; [] when cancelled. */
  pickFiles(): Promise<string[]>
  /** Relative paths under `cwd` (and normalized absolute paths under Workspace Scope dirs) matching `query`. */
  searchFiles(cwd: string, query: string, additionalDirectories?: string[]): Promise<string[]>
  /** Opens agy's own login window (`agy acp --login`) and waits for the login. */
  loginWithGoogle(): Promise<void>
  /** Everything changed in `cwd` since the fork point from the session's compare branch. */
  gitChanges(sessionId: string, cwd: string): Promise<ChangesSummary>
  gitDiff(sessionId: string, cwd: string, req: DiffRequest): Promise<DiffResult>
  gitBranches(cwd: string): Promise<BranchList>
  /** Remembers the compare branch for the session; null restores the default. */
  gitSetCompare(sessionId: string, branch: string | null): Promise<void>
  /** gh status plus the PR bound to this session's current branch, and push / dirty state. */
  gitPr(
    sessionId: string,
    cwd: string
  ): Promise<{
    gh: GhStatus
    branch: string | null
    pr: PrInfo | null
    pushed: boolean
    dirty: boolean
  }>
  /**
   * Opens GitHub's compare page for the session's current branch in the browser. 'no_remote':
   * no GitHub remote; 'not_pushed': no upstream or unpushed commits (nothing is opened).
   */
  openCompare(sessionId: string, cwd: string): Promise<'opened' | 'not_pushed' | 'no_remote'>
  /** Absolute paths inside a known session folder only; rejects otherwise. */
  revealPath(path: string): Promise<void>
  openPath(path: string): Promise<void>
  /** Relative to this loaded session. Explorer opens directories and selects files. */
  previewPathInfo(sessionId: string, path: string): Promise<PreviewPathInfo>
  explorePath(sessionId: string, path: string): Promise<void>
  previewFile(sessionId: string, path: string): Promise<FilePreview>
  widgetPreview(sessionId: string, path: string): Promise<string>
  mcpApp(sessionId: string, action: McpAppAction): Promise<McpAppResult>
  /**
   * Hides the session in this app's sidebar (agy's data is untouched). 'running': a turn is
   * in progress; nothing is recorded.
   */
  archiveSession(
    sessionId: string,
    o?: { force?: boolean; fingerprint?: string | null }
  ): Promise<
    | { ok: true }
    | { ok: false; reason: 'running' }
    | { ok: false; reason: 'dirty'; files: number; fingerprint: string | null }
  >
  unarchiveSession(sessionId: string): Promise<void>
  /** Repo state of a folder plus its branches (`branches` is null when it is not a repo). */
  repoInfo(
    folder: string
  ): Promise<{ repo: RepoState; defaultBranch: string | null; branches: BranchList | null }>
  /**
   * Creates a worktree for a new session (progress arrives as `worktree` broadcasts). Rejects on
   * failure or cancel, after the half-made directory and branch are removed.
   */
  createWorktree(o: {
    folder: string
    sourceBranch: string
    firstMessage: string
    /** Renderer-chosen id (8-64 of A-Za-z0-9-): the worktree id and the id on its progress broadcasts. */
    requestId?: string
  }): Promise<{ id: string; cwd: string }>
  cancelWorktree(id: string): Promise<void>
  /** Records which session runs in the worktree. */
  attachWorktreeSession(id: string, sessionId: string): Promise<void>
  work(sessionId: string, action: WorkAction): Promise<WorkState>
  dev(sessionId: string, action: DevAction): Promise<DevSnapshot>
  extension(action: ExtensionAction): Promise<ExtensionResult>
  inspectMcp(action: InspectAction): Promise<InspectResult>
  managedMcp(): Promise<ManagedServer[]>
  changeMcp(action: McpChange): Promise<McpChangeResult>
  sessionMcp(sessionId: string): Promise<McpMount[]>
  setSessionMcp(sessionId: string, id: string, on: boolean): Promise<'reloaded' | 'deferred'>
  pluginList(): Promise<PluginInfo[]>
  /** Switches a plugin on or off; sessions using its features reload (2 at a time). */
  setPluginEnabled(id: string, on: boolean): Promise<void>
  /** Calls a method the plugin's main side exposes; rejects for unknown plugins or methods. */
  pluginCall(pluginId: string, method: string, ...args: unknown[]): Promise<unknown>
  /** Feature toggles of active plugins for a session; null = the defaults for a new one. */
  sessionFeatures(sessionId: string | null): Promise<SessionFeatureInfo[]>
  /** 'deferred': the session is busy and reloads when its turn ends. Rejects if the reload fails. */
  setSessionFeature(sessionId: string, key: string, on: boolean): Promise<'reloaded' | 'deferred'>
  activityList(sessionId: string): Promise<ActivitySnapshot>
  activityDetail(sessionId: string, itemId: string): Promise<ActivityDetail | null>
  /** Enable or disable on-demand brain watching for a session while its Activity panel is open. */
  activityWatch(sessionId: string | null): Promise<void>
  /** Dismiss one completed item or bulk-clear completed items via bounded desktop watermark. */
  activityClear(sessionId: string, itemId?: string): Promise<ActivitySnapshot>
  /** Local path of a dropped file (preload only, no IPC). */
  pathForFile(file: File): string
  onHost(cb: (e: HostBroadcast) => void): () => void
}
