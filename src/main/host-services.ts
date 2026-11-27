import type { AgyCli } from './agy/agy-cli'
import type { AppSettingsStore } from './app-settings'
import type { AgyCliCommand, AgyCliResult } from '../shared/agy-cli-data'
import type { AppSettings } from '../shared/app-settings'
import type { HostBroadcast } from '../shared/ipc-contract'
import type { AgentInfo } from '../shared/types'
import type { UsageEntry } from '../shared/usage-summary'

/** IPC methods served here rather than by the SessionManager (see index.ts dispatch). */
export const HOST_METHODS = [
  'getSettings',
  'updateSettings',
  'agentInfo',
  'agyCli',
  'agyChangelog',
  'usageLog'
] as const
export type HostMethod = (typeof HOST_METHODS)[number]
export const isHostMethod = (m: string): m is HostMethod =>
  (HOST_METHODS as readonly string[]).includes(m)

/**
 * App-wide services that don't belong to one session: preferences, agy's read-only commands,
 * what agy said about itself. Changes are pushed to the renderer on the `agy:host` channel.
 */
export class HostServices {
  private info: AgentInfo | null = null
  private loggedOut = false

  constructor(
    private readonly d: {
      settings: AppSettingsStore
      cli: Pick<AgyCli, 'run' | 'changelog'>
      broadcast: (e: HostBroadcast) => void
      applyTheme: (theme: AppSettings['theme']) => void
      usageLog?: { read(sinceMs: number): UsageEntry[] }
    }
  ) {}

  getSettings(): AppSettings {
    return this.d.settings.get()
  }

  updateSettings(patch: Partial<AppSettings>): AppSettings {
    const before = this.d.settings.get().theme
    const settings = this.d.settings.patch(patch)
    if (patch.theme !== undefined || settings.theme !== before) this.d.applyTheme(settings.theme)
    this.d.broadcast({ type: 'settings', settings })
    return settings
  }

  agentInfo(): { info: AgentInfo | null; loggedOut: boolean } {
    return { info: this.info, loggedOut: this.loggedOut }
  }

  setAgentInfo(info: AgentInfo | null): void {
    this.info = info
    this.loggedOut = false
    this.d.broadcast({ type: 'agent', info, loggedOut: false })
  }

  setLoggedOut(loggedOut: boolean): void {
    if (this.loggedOut === loggedOut) return
    this.loggedOut = loggedOut
    this.d.broadcast({ type: 'agent', info: this.info, loggedOut })
  }

  async agyCli(cmd: AgyCliCommand, force = false): Promise<AgyCliResult> {
    const result = await this.d.cli.run(cmd, { force })
    this.d.broadcast({ type: 'cli', result })
    if (!result.ok && result.reason === 'logged-out') this.setLoggedOut(true)
    return result
  }

  agyChangelog(): Promise<string> {
    return this.d.cli.changelog()
  }

  /** The app's own turn log for the last `days` days (usage page). */
  usageLog(days: number): UsageEntry[] {
    return this.d.usageLog?.read(Date.now() - days * 86_400_000) ?? []
  }
}
