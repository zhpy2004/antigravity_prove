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

/** agy will not load a tool whose name is longer than this. */
export const AGY_TOOL_NAME_MAX = 64
/** agy prefixes MCP tools with `mcp_<server>_`; plugin tools are served by `agyhost`. */
const AGY_PLUGIN_TOOL_PREFIX = 'mcp_agyhost_'

/** The name agy gives a plugin tool: `mcp_agyhost_<pluginId>_<tool>`. */
export function agyToolName(pluginId: string, tool: string): string {
  return AGY_PLUGIN_TOOL_PREFIX + toolNameFor(pluginId, tool)
}

/** Just the parts of a plugin that end up in agy's tool names. */
export interface PluginNames {
  manifest: { id: string }
  features?: { tools: { name: string }[] }[]
}

/**
 * Why agy could not use this plugin's tools, or null. Checked before the plugin starts, so a
 * name agy would silently drop shows up as a failed plugin instead.
 */
export function pluginProblem(p: PluginNames): string | null {
  const id = p.manifest.id
  if (!isPluginId(id))
    return (
      `plugin id "${id}" is invalid: use 2 to 31 characters, lowercase letters and digits, ` +
      `starting with a letter`
    )
  for (const f of p.features ?? []) {
    for (const t of f.tools) {
      const name = agyToolName(id, t.name)
      if (name.length > AGY_TOOL_NAME_MAX) {
        const room = AGY_TOOL_NAME_MAX - agyToolName(id, '').length
        return (
          `tool "${t.name}" is called "${name}" in agy, ${name.length} characters; agy allows at ` +
          `most ${AGY_TOOL_NAME_MAX}, so with plugin id "${id}" a tool name may have at most ` +
          `${room} characters`
        )
      }
    }
  }
  return null
}

export function featureKey(pluginId: string, featureId: string): string {
  return `${pluginId}.${featureId}`
}
