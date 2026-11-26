// ACP payload subset (field names match the Phase 1 agy 1.5.9 captures),
// host events and view types. Shared by main, preload and renderer.

export type ToolKind = 'read' | 'edit' | 'delete' | 'move' | 'search' | 'execute' | 'think' | 'fetch' | 'switch_mode' | 'other'
export type ToolStatus = 'pending' | 'in_progress' | 'completed' | 'failed'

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
    | { type: 'content'; content: { type: 'text'; text: string } }
  )[]
}

export type AcpSessionUpdate =
  | { sessionUpdate: 'user_message_chunk' | 'agent_message_chunk' | 'agent_thought_chunk'; content: { type: 'text'; text: string } }
  | ({ sessionUpdate: 'tool_call' | 'tool_call_update' } & AcpToolCall)
  | { sessionUpdate: 'usage_update'; used: number; size: number }
  | { sessionUpdate: 'session_info_update'; title?: string }
  | { sessionUpdate: 'available_commands_update'; availableCommands: { name: string; description: string }[] }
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
export type PermissionOutcome = { outcome: { outcome: 'selected'; optionId: string } } | { outcome: { outcome: 'cancelled' } }
export interface PromptResult {
  stopReason: 'end_turn' | 'max_tokens' | 'max_turn_requests' | 'refusal' | 'cancelled'
  usage?: Record<string, number>
}
export interface SessionInit {
  sessionId: string
  configOptions: ConfigOption[]
  tierName?: string
}
export interface SessionSummary {
  sessionId: string
  title?: string
  cwd?: string
  updatedAt?: string
}
export interface McpServerSpec {
  name: string
  command: string
  args: string[]
  env: { name: string; value: string }[]
}
