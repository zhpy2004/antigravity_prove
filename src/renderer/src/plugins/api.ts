import type { ComponentType, ReactNode } from 'react'
import type { MessageText, PluginManifest } from '../../../shared/plugin-api'
import type { ToolItem } from '../../../shared/types'

export interface MenuItem<C> {
  id: string
  label: MessageText
  icon?: ReactNode
  run(ctx: C): void
}

export type MessageAction = MenuItem<{ sessionId: string; text: string }>

export interface RendererHost {
  pluginId: string
  lang: 'zh' | 'en'
  call<T = unknown>(method: string, ...args: unknown[]): Promise<T>
  send(sessionId: string, text: string): Promise<'sent' | 'queued'>
  toast(t: { text: string; action?: { label: string; run(): void } }): void
  /** `chars`: what the chip counts when `text` holds more than the user's content (a lead-in note). */
  addReference(
    sessionId: string,
    ref: { tag: string; label: string; text: string; chars?: number }
  ): void
  onEvent(cb: (event: string, data: unknown) => void): () => void
  revealPath(path: string): Promise<void>
  activeSession(): { sessionId: string; cwd?: string } | null
  /** Opens Settings > Plugins. */
  openSettings(): void
}

export interface RendererSlots {
  titlebarItems?: ComponentType<{ host: RendererHost }>[]
  messageActions?: MessageAction[]
  selectionMenuItems?: MenuItem<{ sessionId: string; text: string }>[]
  fileMenuItems?: MenuItem<{ sessionId: string; path: string }>[]
  composerBanners?: ComponentType<{ host: RendererHost; sessionId: string }>[]
  promptBlocks?: { tag: string; render: ComponentType<{ label: string; text: string }> }[]
  toolCards?: Record<
    string,
    ComponentType<{
      host: RendererHost
      sessionId: string
      item: ToolItem
      args: Record<string, unknown>
    }>
  >
  settingsSection?: ComponentType<{ host: RendererHost }>
}

export interface RendererPlugin {
  manifest: PluginManifest
  slots: RendererSlots
}
