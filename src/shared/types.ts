// ACP payload subset (field names match the Phase 1 agy 1.5.9 captures),
// host events and view types. Shared by main, preload and renderer.

export type ToolKind =
  | 'read'
  | 'edit'
  | 'delete'
  | 'move'
  | 'search'
  | 'execute'
  | 'think'
  | 'fetch'
  | 'switch_mode'
  | 'other'
export type ToolStatus = 'pending' | 'in_progress' | 'completed' | 'failed'

export interface ToolImage {
  type: 'image'
  data: string
  mimeType: string
}
export type ToolBlock =
  { type: 'text'; text: string } | ToolImage | { type: 'resource_link'; uri: string; name?: string }

export interface AcpToolCall {
  toolCallId: string
  name?: string
  title?: string
  kind?: ToolKind
  status?: ToolStatus
  args?: Record<string, unknown>
  rawInput?: Record<string, unknown>
  rawOutput?: { output?: string; exit_code?: number }
  locations?: { path: string; line?: number }[]
  content?: (
    | { type: 'diff'; path: string; oldText?: string; newText: string }
    | ToolBlock
    | { type: 'content'; content: ToolBlock }
  )[]
  outputTruncated?: boolean
  imagesOmitted?: boolean
}

export type AcpSessionUpdate =
  | {
      sessionUpdate: 'user_message_chunk' | 'agent_message_chunk' | 'agent_thought_chunk'
      content: { type: 'text'; text: string }
    }
  | ({ sessionUpdate: 'tool_call' | 'tool_call_update' } & AcpToolCall)
  | { sessionUpdate: 'usage_update'; used: number; size: number }
  | { sessionUpdate: 'session_info_update'; title?: string }
  | {
      sessionUpdate: 'available_commands_update'
      availableCommands: { name: string; description: string }[]
    }
  | { sessionUpdate: 'config_option_update'; configOptions: ConfigOption[] }
  | { sessionUpdate: 'current_mode_update'; currentModeId: string }
  | { sessionUpdate: string; [k: string]: unknown } // everything else (incl. plan) passes through; the reducer ignores it

export interface ConfigOption {
  id: 'model' | 'thought_level' | 'mode' | string
  name: string
  currentValue: string
  options: { value: string; name: string; description?: string }[]
}
export interface PermissionOption {
  optionId: string
  name: string
  kind: 'allow_once' | 'allow_always' | 'reject_once' | 'reject_always'
}
export interface RequestPermissionParams {
  sessionId: string
  toolCall: AcpToolCall
  options: PermissionOption[]
}
// Main-process projection for approval cards. Only the original ACP request
// retained by SessionManager can authorize a call.
export interface PermissionView extends RequestPermissionParams {
  canRemember?: boolean
  sensitivePath?: boolean
  preview?: { redacted: boolean; truncated: boolean; conflict: boolean }
}

export type PermissionOutcome =
  { outcome: { outcome: 'selected'; optionId: string } } | { outcome: { outcome: 'cancelled' } }
export interface PromptResult {
  stopReason: 'end_turn' | 'max_tokens' | 'max_turn_requests' | 'refusal' | 'cancelled'
  usage?: Record<string, number>
  _meta?: {
    antigravity?: {
      turnUsage?: Record<string, unknown>
    }
  }
}
/** The subscription tier agy reports in session/new|load `_meta.antigravity.tier`. */
export interface Tier {
  name: string
  id?: string
  upgradeUri?: string
}
export interface SlashCommand {
  name: string
  description: string
}
/** Shared live session options, tier and slash commands published by the active agy Core. */
export interface RuntimeCatalog {
  configOptions: ConfigOption[]
  tier?: Tier
  commands?: SlashCommand[]
  fetchedAt: number
}
/** A newer agy Core version (or higher-priority binary) detected on disk while active work prevented silent reload. */
export interface AgyUpgradeInfo {
  currentVersion: string
  availableVersion: string
  availablePath: string
}
/** One-time notice emitted when a strictly newer agy Core version becomes active. */
export interface AgyVersionNotice {
  version: string
  previousVersion: string
}
export interface SessionInit {
  sessionId: string
  configOptions: ConfigOption[]
  /** = tier.name (kept for the composer badge). */
  tierName?: string
  tier?: Tier
  additionalDirectories?: string[]
}
/** A branch inherits conversation text (excerpt) or full server history (native). */
export interface ForkTurn {
  user: string
  assistant: string
  files?: string[]
  interrupted?: boolean
}
export interface ForkOrigin {
  parent: string
  turn: number
  mode?: 'native' | 'excerpt'
}
export interface ForkResult {
  init: SessionInit
  cwd: string
  mode?: 'native' | 'excerpt'
}
/** What agy says about itself in `initialize`. */
export interface AgentInfo {
  name?: string
  version?: string
  authMethods: { id: string; name: string; description?: string }[]
  promptCapabilities: { image: boolean; audio?: boolean; embeddedContext: boolean }
  canLoadSession?: boolean
  canResumeSession?: boolean
  canAdditionalDirectories?: boolean
  canForkSession?: boolean
  canLogout: boolean
}
export interface ConversationLabels {
  tags?: string[]
  pinned?: boolean
  starred?: boolean
  conversationGroupId?: string
}
export interface SessionSummary {
  fork?: ForkOrigin
  labels?: ConversationLabels
  sessionId: string
  title?: string
  cwd?: string
  updatedAt?: string
  /** Where it came from: the Antigravity desktop app, or created by this app. */
  source?: 'desktop' | 'app'
  /** false: a desktop conversation outside any project (listed under "Conversations"). */
  inProject?: boolean
  /** When it was archived in this app (hidden from the main list, shown under "Archived"). */
  archivedAt?: number
  /** Worktree sessions: the folder the worktree was made from, its branch and state. */
  originFolder?: string
  branch?: string
  /** The branch the worktree was started from. */
  sourceBranch?: string
  worktree?: 'ready' | 'removed'
}
export interface McpServerSpec {
  name: string
  command: string
  args: string[]
  env: { name: string; value: string }[]
}

// ---- host events & view (Task 4) ----

export interface PlanStep {
  content: string
  status: 'pending' | 'in_progress' | 'completed'
}
export interface AskQuestion {
  question: string
  header?: string
  options: { label: string; description?: string }[]
  multiSelect?: boolean
}
export type AskAnswers = Record<string, string | string[]> // key = question text
export interface WrapUpAction {
  label: string
  prompt: string
}
export type PermissionResolution = 'allowed' | 'denied' | 'cancelled' | 'auto'
export type HostEvent =
  | {
      kind: 'fork_history'
      fork: ForkOrigin
      title: string
      turns: ForkTurn[]
      shortened?: boolean
    }
  | { kind: 'workspace_scope'; additionalDirectories: string[] }
  | { kind: 'turn_start'; text: string; attachments?: Attachment[] }
  /** An informational line in the transcript (e.g. a missing attachment); the turn goes on. */
  | { kind: 'notice'; text: string }
  | {
      kind: 'turn_end'
      result: PromptResult
      durationMs?: number
      usageCommandText?: string
      skipQuotaRefresh?: boolean
    }
  /** Restored per-turn durations (aligned with replayed user prompts) on session reload. */
  | { kind: 'turn_durations'; durations: (number | undefined)[] }
  | { kind: 'plan'; steps: PlanStep[] }
  | { kind: 'wrapup'; recap: string; actions: WrapUpAction[] }
  | { kind: 'ask'; askId: string; questions: AskQuestion[] }
  | { kind: 'ask_resolved'; askId: string; answers: AskAnswers | 'cancelled' }
  /** Not answered within the in-turn wait: the turn goes on without it, the card stays open. */
  | { kind: 'ask_deferred'; askId: string }
  | {
      kind: 'permission'
      requestKey: string
      params: PermissionView
      autoApproved?: true
      wakeup?: true
    }
  | { kind: 'permission_resolved'; requestKey: string; resolution: PermissionResolution }
  | { kind: 'wakeup' }
  | { kind: 'agent_exit'; code: number | null }
  | { kind: 'turn_error'; message: string } // session/prompt failed with an RPC error (agent still alive)
  /** The session is reloaded so agy gets the new plugin features (start → done | failed). */
  | { kind: 'reload'; phase: 'start'; mode?: 'resume' | 'load' }
  | { kind: 'reload'; phase: 'done'; configOptions: ConfigOption[] }
  | { kind: 'reload'; phase: 'failed'; message: string; silent?: true }

export interface ToolItem {
  type: 'tool'
  id: string
  name: string
  kind: ToolKind
  status: ToolStatus
  title: string
  summary?: string
  /** UI identity from an MCP wrapper, even if the final update omits its arguments. */
  desktopTool?: boolean
  paths: string[]
  diffs: { path: string; oldText?: string; newText: string }[]
  output?: string
  outputTruncated?: boolean
  images?: ToolImage[]
  imagesOmitted?: boolean
  startedAt?: number
  exitCode?: number
  rawInput?: unknown
  wakeup?: true
}
export type TranscriptItem =
  // `echo` (user items only): live echo of a host-sent prompt seen so far, so it is not shown twice.
  | {
      type: 'user' | 'agent' | 'thought'
      id: string
      text: string
      echo?: string
      /** Measured by the host on the user item of a completed turn. Absent on ACP replay. */
      durationMs?: number
      /** user items: images / files sent with the message (shown by the host). */
      attachments?: Attachment[]
      wakeup?: true
    }
  | ToolItem
  | {
      type: 'permission'
      id: string
      params: PermissionView
      resolution?: PermissionResolution
      wakeup?: true
    }
  | {
      type: 'ask'
      id: string
      questions: AskQuestion[]
      answers?: AskAnswers | 'cancelled'
      /** The turn moved on; answering sends the answer as a new message. */
      deferred?: boolean
    }
  /** resetAt: when agy's quota resets (epoch ms), parsed from a quota error. */
  | { type: 'notice'; id: string; text: string; resetAt?: number }
export interface TranscriptSnapshot {
  sessionId: string
  items: TranscriptItem[]
  truncated: boolean
}
export interface SessionView {
  sessionId: string
  fork?: ForkOrigin
  forkShortened?: boolean
  title?: string
  cwd?: string
  additionalDirectories?: string[]
  tierName?: string
  items: TranscriptItem[]
  plan: PlanStep[]
  wrapup: { recap: string; actions: WrapUpAction[] } | null
  usage: { used: number; size: number } | null
  running: boolean
  configOptions: ConfigOption[]
  commands: { name: string; description: string }[]
  exited: boolean
  /** session/load in flight: agy is still replaying history into this view. */
  loading?: boolean
  /** Local snapshot rendered; background session/resume is still attaching (sending paused). */
  connecting?: boolean
  /** True when the local cold-open snapshot only contains the most recent tail of a large transcript. */
  snapshotTruncated?: boolean
  /** Reloading to apply changed plugin features (set with `loading`). */
  applying?: boolean
  /** Restore the previous transcript if an ACP reload fails mid-replay. */
  beforeReload?: SessionView
  /** session/load was refused because the session's worktree was cleaned up. */
  worktreeGone?: boolean
  source?: 'desktop' | 'app'
}

// ---- main ↔ renderer (Task 8/9); defined here so the renderer never imports main code ----

export interface QueuedPrompt {
  id: string
  sessionId: string
  text: string
  createdAt: number
  /** Only paths are kept (never file contents), read again when the message is sent. */
  attachments?: Attachment[]
}

/** A file sent with a message. Images and bounded audio go inline; other files as links agy reads itself. */
export type Attachment =
  | { kind: 'image'; path: string; name: string; mimeType: string }
  | { kind: 'audio'; path: string; name: string; mimeType: string }
  | { kind: 'file'; path: string; name: string }

/** ACP session/prompt content blocks this app sends. */
export type PromptBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string }
  | { type: 'audio'; data: string; mimeType: string }
  | { type: 'resource_link'; uri: string; name: string }
export type QueueOp =
  | { kind: 'edit'; id: string; text: string }
  | { kind: 'remove'; id: string }
  | { kind: 'move'; id: string; toIndex: number }
export type ManagerEvent = { sessionId: string } & (
  | { type: 'update'; update: AcpSessionUpdate; wakeup?: true }
  | { type: 'host'; event: HostEvent }
  | { type: 'queue'; items: QueuedPrompt[] }
)
