import type { BrowserWindow } from 'electron'
import type { MessageText, PluginManifest, PluginToolDef } from '../../shared/plugin-api'
import type { PluginStore } from './plugin-store'

export interface SessionFeature {
  id: string
  label: MessageText
  defaultOn(): boolean
  prompt: string
  tools: PluginToolDef[]
}

export interface ToolContext {
  sessionId: string
  cwd: string
}

export interface MainHost {
  pluginId: string
  store: PluginStore
  /** Delivered to the renderer as HostBroadcast { type: 'plugin', pluginId, event, data }. */
  broadcast(event: string, data?: unknown): void
  onWindowFocus(cb: (focused: boolean) => void): () => void
  send(sessionId: string, text: string): Promise<'sent' | 'queued'>
  /** The main window, for plugins that need to read or set its position. */
  appWindow(): BrowserWindow | null
  /** Folder of an opened session, or null. */
  sessionCwd(sessionId: string): string | null
}

export interface MainPlugin {
  manifest: PluginManifest
  activate(host: MainHost): void | Promise<void>
  deactivate?(): void
  methods?: Record<string, (...args: unknown[]) => unknown>
  features?: SessionFeature[]
  /** Keys are tool names without the plugin-id prefix. */
  tools?: Record<string, (args: Record<string, unknown>, ctx: ToolContext) => unknown>
}
