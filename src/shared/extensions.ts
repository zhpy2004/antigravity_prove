export type Scope = 'personal' | 'project'
export interface SkillEntry {
  key: string
  name: string
  description: string
  path: string
  /** Verified alternative CLI paths for display and search only. */
  aliases?: string[]
  scope: Scope | 'builtin' | 'plugin'
  plugin?: string
  enabled: boolean
  issue?: string
  modelInvocable?: boolean
  /** The manifest can independently forbid user-initiated slash commands. */
  slashInvocable?: boolean
  /** User-level directory read by multiple hosts. Never edit it from Desktop. */
  shared?: boolean
}
export interface SkillDetail {
  text: string
  files: string[]
  revision: string
}
export type PluginOperation = 'validate' | 'install' | 'import' | 'enable' | 'disable' | 'uninstall'
export type ExtensionAction = { sessionId?: string } & (
  | { kind: 'catalog' }
  | { kind: 'reload'; sessionId: string }
  | { kind: 'read'; key: string; file?: string }
  | { kind: 'create'; scope: Scope; text: string }
  | { kind: 'importSkill'; scope: Scope }
  | { kind: 'edit'; key: string; revision: string; text: string }
  | { kind: 'toggle' | 'remove'; key: string }
  | { kind: 'plugin'; op: PluginOperation; target: string }
)
export interface ExtensionResult {
  skills?: SkillEntry[]
  detail?: SkillDetail
  cancelled?: boolean
  summary?: string
  reload?: 'deferred' | 'reloaded'
}
export interface McpInspection {
  tools: { name: string; description?: string }[]
  resources: { name: string; uri: string; ref?: string }[]
  prompts: { name: string; arguments?: { name: string; required?: boolean }[] }[]
  templates: { name: string; uriTemplate: string }[]
  checkedAt: number
  version?: string
}
export type InspectAction = { id: string } & (
  | { kind: 'inspect' | 'authorize' | 'forget' }
  | { kind: 'resource'; uri: string; ref?: string }
  | { kind: 'prompt'; name: string; args: Record<string, string> }
)
export type InspectResult = { inventory?: McpInspection; text?: string }

/** Opaque per-connection reference. A renderer can never supply the upstream resource URI. */
export interface McpAppCard {
  id: string
  server: string
  tool: string
}
export interface McpAppEntry extends McpAppCard {
  surface: 'aux_pane' | 'global'
  title: string
}
export type McpAppAction =
  | { kind: 'sync'; id: string; revision: number }
  | { kind: 'launch'; id: string }
  | { kind: 'close'; id: string }
  | { kind: 'message'; id: string; text: string; newConversation?: boolean }
  | { kind: 'context'; id: string; blocks: unknown[] }
  | { kind: 'link' | 'file'; id: string; url: string }
  | { kind: 'list' }
  | { kind: 'open'; id: string }
  | { kind: 'call'; id: string; name: string; args: Record<string, unknown> }
export interface McpAppResult {
  update?: { revision: number; input: Record<string, unknown>; result?: Record<string, unknown> }
  cards?: McpAppCard[]
  entries?: McpAppEntry[]
  conversationId?: string
  context?: string
  file?: string
  view?: {
    url: string
    input: Record<string, unknown>
    result?: Record<string, unknown>
    border?: boolean
    id?: string
  }
  result?: Record<string, unknown>
}
