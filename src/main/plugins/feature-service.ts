import {
  featureKey,
  toolNameFor,
  type PluginToolDef,
  type SessionFeatureInfo
} from '../../shared/plugin-api'
import type { PluginHost } from './plugin-host'
import type { SessionFeatureStore } from './session-features'
import type { MainPlugin, ToolContext } from './types'

/** What SessionManager needs from the plugin system (FeatureService implements it). */
export interface PluginSessionPort {
  /** Only features of active plugins. Order of precedence: stored > initial > defaultOn(). */
  resolve(sessionId: string | null, initial?: Record<string, boolean>): Record<string, boolean>
  remember(sessionId: string, features: Record<string, boolean>): void
  /** Tool names already carry the `<pluginId>_` prefix. */
  contributions(features: Record<string, boolean>): { promptAppend: string; tools: PluginToolDef[] }
  callTool(
    name: string,
    args: Record<string, unknown>,
    ctx: ToolContext & { features: Record<string, boolean> }
  ): Promise<unknown>
  /** `name` carries the `<pluginId>_` prefix. */
  hasTool(name: string): boolean
}

interface ToolOwner {
  plugin: MainPlugin
  /** Tool name without the plugin prefix. */
  tool: string
  featureKey: string
}

export class FeatureService implements PluginSessionPort {
  private host: PluginHost
  private store: SessionFeatureStore

  constructor(o: { host: PluginHost; store: SessionFeatureStore }) {
    this.host = o.host
    this.store = o.store
  }

  resolve(
    sessionId: string | null,
    initial: Record<string, boolean> = {}
  ): Record<string, boolean> {
    const saved = (sessionId !== null ? this.store.get(sessionId) : undefined) ?? {}
    const out: Record<string, boolean> = {}
    for (const p of this.host.active()) {
      for (const f of p.features ?? []) {
        const key = featureKey(p.manifest.id, f.id)
        out[key] = saved[key] ?? initial[key] ?? f.defaultOn()
      }
    }
    return out
  }

  /** Merges into what is stored, so choices for plugins that are switched off right now survive. */
  remember(sessionId: string, features: Record<string, boolean>): void {
    this.store.set(sessionId, { ...this.store.get(sessionId), ...features })
  }

  list(sessionId: string | null): SessionFeatureInfo[] {
    const on = this.resolve(sessionId)
    return this.host.active().flatMap((p) =>
      (p.features ?? []).map((f) => ({
        key: featureKey(p.manifest.id, f.id),
        pluginId: p.manifest.id,
        featureId: f.id,
        label: f.label,
        on: on[featureKey(p.manifest.id, f.id)] === true
      }))
    )
  }

  contributions(features: Record<string, boolean>): {
    promptAppend: string
    tools: PluginToolDef[]
  } {
    const prompts: string[] = []
    const tools: PluginToolDef[] = []
    for (const p of this.host.active()) {
      for (const f of p.features ?? []) {
        if (features[featureKey(p.manifest.id, f.id)] !== true) continue
        if (f.prompt) prompts.push(f.prompt)
        for (const t of f.tools) tools.push({ ...t, name: toolNameFor(p.manifest.id, t.name) })
      }
    }
    return { promptAppend: prompts.join('\n\n'), tools }
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
    ctx: ToolContext & { features: Record<string, boolean> }
  ): Promise<unknown> {
    const owner = this.ownerOf(name)
    if (!owner) throw new Error(`unknown tool: ${name}`)
    if (ctx.features[owner.featureKey] !== true)
      throw new Error(`tool ${name} is not enabled for this session`)
    const tools = owner.plugin.tools
    const handler = tools && Object.hasOwn(tools, owner.tool) ? tools[owner.tool] : undefined
    if (typeof handler !== 'function') throw new Error(`unknown tool: ${name}`)
    return handler(args, { sessionId: ctx.sessionId, cwd: ctx.cwd })
  }

  hasTool(name: string): boolean {
    return this.ownerOf(name) !== undefined
  }

  private ownerOf(name: string): ToolOwner | undefined {
    for (const plugin of this.host.active()) {
      for (const f of plugin.features ?? []) {
        for (const t of f.tools) {
          if (toolNameFor(plugin.manifest.id, t.name) === name)
            return {
              plugin,
              tool: t.name,
              featureKey: featureKey(plugin.manifest.id, f.id)
            }
        }
      }
    }
    return undefined
  }
}
