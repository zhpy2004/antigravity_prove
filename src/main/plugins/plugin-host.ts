import { join } from 'node:path'
import type { BrowserWindow } from 'electron'
import type { PluginInfo } from '../../shared/plugin-api'
import { PluginStore } from './plugin-store'
import type { MainHost, MainPlugin } from './types'

export interface PluginHostOptions {
  plugins: MainPlugin[]
  /** userData/plugins */
  dataDir: string
  isEnabled(id: string): boolean
  broadcast(pluginId: string, event: string, data?: unknown): void
  send(sessionId: string, text: string): Promise<'sent' | 'queued'>
  appWindow(): BrowserWindow | null
  sessionCwd(sessionId: string): string | null
  log?(msg: string): void
}

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/**
 * Main-process side of the plugin system: activates the enabled plugins, gives each its own
 * storage, and routes renderer calls to plugin methods. A misbehaving plugin never takes the
 * host down: activate errors are recorded, method errors come back as rejections.
 */
export class PluginHost {
  private activated = new Set<string>()
  private failed = new Map<string, string>()
  /** Intended on/off state; falls back to the settings until start() or setEnabled() sets it. */
  private wanted = new Map<string, boolean>()
  private chain = new Map<string, Promise<void>>()
  private focusSubs = new Map<string, Set<(focused: boolean) => void>>()

  constructor(private o: PluginHostOptions) {}

  async start(): Promise<void> {
    for (const p of this.o.plugins) {
      const id = p.manifest.id
      // A setEnabled() that got in before start() wins over the stored setting.
      if (!this.wanted.has(id)) this.wanted.set(id, this.o.isEnabled(id))
      await this.enqueue(id, this.wanted.get(id) === true)
    }
  }

  /** Resolves once this change (and any earlier change to the same plugin) has been applied. */
  async setEnabled(id: string, on: boolean): Promise<void> {
    if (!this.o.plugins.some((x) => x.manifest.id === id)) return
    this.wanted.set(id, on)
    await this.enqueue(id, on)
  }

  list(): PluginInfo[] {
    return this.o.plugins.map((p) => {
      const id = p.manifest.id
      const failed = this.failed.get(id)
      return {
        ...p.manifest,
        enabled: this.wanted.get(id) ?? this.o.isEnabled(id),
        ...(failed !== undefined ? { failed } : {})
      }
    })
  }

  /** Plugins that are enabled and activated without error. */
  active(): MainPlugin[] {
    return this.o.plugins.filter((p) => this.activated.has(p.manifest.id))
  }

  async call(pluginId: string, method: string, args: unknown[]): Promise<unknown> {
    const fn = this.active().find((p) => p.manifest.id === pluginId)?.methods
    const m = fn && Object.hasOwn(fn, method) ? fn[method] : undefined
    if (typeof m !== 'function') throw new Error(`unknown plugin method: ${pluginId}.${method}`)
    return m(...args)
  }

  windowFocus(focused: boolean): void {
    for (const [id, subs] of this.focusSubs) {
      for (const cb of [...subs]) {
        try {
          cb(focused)
        } catch (e) {
          this.o.log?.(`plugin ${id}: window focus handler failed: ${messageOf(e)}`)
        }
      }
    }
  }

  /**
   * Changes to one plugin run one after another, so an activate that is still pending can never
   * be overtaken by a later on/off: activate runs at most once per off-to-on change, and
   * deactivate runs once per successful activate that is turned off. Steps never reject.
   */
  private enqueue(id: string, on: boolean): Promise<void> {
    const p = this.o.plugins.find((x) => x.manifest.id === id)
    if (!p) return Promise.resolve()
    const prev = this.chain.get(id) ?? Promise.resolve()
    const next = prev.then(() => this.apply(p, on))
    this.chain.set(id, next)
    return next
  }

  private async apply(p: MainPlugin, on: boolean): Promise<void> {
    const id = p.manifest.id
    if (on) {
      if (!this.activated.has(id)) await this.activate(p)
    } else {
      this.failed.delete(id)
      this.deactivate(p)
    }
  }

  private async activate(p: MainPlugin): Promise<void> {
    const id = p.manifest.id
    this.failed.delete(id)
    try {
      await p.activate(this.hostFor(id))
      this.activated.add(id)
    } catch (e) {
      this.failed.set(id, messageOf(e))
      this.focusSubs.delete(id)
      this.o.log?.(`plugin ${id}: activate failed: ${messageOf(e)}`)
    }
  }

  private deactivate(p: MainPlugin): void {
    const id = p.manifest.id
    if (!this.activated.delete(id)) return
    try {
      p.deactivate?.()
    } catch (e) {
      this.o.log?.(`plugin ${id}: deactivate failed: ${messageOf(e)}`)
    }
    this.focusSubs.delete(id)
  }

  private hostFor(id: string): MainHost {
    return {
      pluginId: id,
      store: new PluginStore(join(this.o.dataDir, id)),
      broadcast: (event, data) => this.o.broadcast(id, event, data),
      onWindowFocus: (cb) => {
        let subs = this.focusSubs.get(id)
        if (!subs) this.focusSubs.set(id, (subs = new Set()))
        subs.add(cb)
        return () => {
          this.focusSubs.get(id)?.delete(cb)
        }
      },
      send: (sessionId, text) => this.o.send(sessionId, text),
      appWindow: () => this.o.appWindow(),
      sessionCwd: (sessionId) => this.o.sessionCwd(sessionId)
    }
  }
}
