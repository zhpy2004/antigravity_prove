export interface McpDraft {
  id: string
  /** HTTPS endpoint for http, otherwise an absolute executable. */
  command: string
  transport?: 'http' | 'stdio'
  auth?: 'none' | 'bearer' | 'oauth'
  clientId?: string
  disabledTools?: string[]
  args: string[]
  /** Names only. Values are resolved in the main process at mount time. */
  env: string[]
  defaultOn: boolean
}

export interface ManagedServer extends McpDraft {
  enabled: boolean
}

export type McpChange =
  | { kind: 'save'; draft: McpDraft; editing: boolean }
  | { kind: 'enable'; id: string; on: boolean }
  | { kind: 'remove'; id: string }

export interface McpMount {
  id: string
  on: boolean
  state: 'off' | 'submitted' | 'pending' | 'failed' | 'blocked'
  issue?: string
  disabled?: boolean
  connection?: 'connecting' | 'connected' | 'disconnected' | 'error'
}

export type McpChangeResult = 'saved' | 'cancelled' | 'deferred' | 'failed'
