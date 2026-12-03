// Types and helpers shared by the main process, the renderer and plugin code.

export type MessageText = { zh: string; en: string }

export interface PluginManifest {
  id: string
  name: MessageText
  version: string
  description: MessageText
  private?: boolean
}

export interface PluginToolDef {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

export interface PluginInfo extends PluginManifest {
  enabled: boolean
  failed?: string
}

export interface SessionFeatureInfo {
  key: string
  pluginId: string
  featureId: string
  label: MessageText
  on: boolean
}

const PLUGIN_ID = /^[a-z][a-z0-9]{1,30}$/

/** Plugin ids end up inside tool names, so no hyphens. */
export function isPluginId(s: string): boolean {
  return PLUGIN_ID.test(s)
}

export function toolNameFor(pluginId: string, tool: string): string {
  return `${pluginId}_${tool}`
}

export function featureKey(pluginId: string, featureId: string): string {
  return `${pluginId}.${featureId}`
}
