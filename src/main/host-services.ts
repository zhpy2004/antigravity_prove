import { readFileSync } from 'node:fs'
import { saveAttachment } from './attachments'
import { searchFiles } from './file-search'
import type { AgyCli } from './agy/agy-cli'
import { compareVersions, parseAgyVersion } from './agy/locate'
import type { AppSettingsStore } from './app-settings'
import type { AgyCliCommand, AgyCliResult } from '../shared/agy-cli-data'
import type { AppSettings, SettingsPatch } from '../shared/app-settings'
import { FULL_ACCESS, withFullAccess } from './full-access'
import type { HostBroadcast, CatalogSurface, RefreshCatalogResult } from '../shared/ipc-contract'
import type {
  AgentInfo,
  AgyUpgradeInfo,
  AgyVersionNotice,
  Attachment,
  ConfigOption,
  ManagerEvent,
  McpServerSpec,
  RuntimeCatalog,
  SessionInit,
  SlashCommand,
  Tier
} from '../shared/types'
import { snapshotFromUsage, type UsageSnapshot } from '../shared/usage-snapshot'
import type { UsageEntry } from '../shared/usage-summary'

const LOGIN_POLL_MS = 15_000
const LOGIN_LIMIT_MS = 10 * 60_000
export const CATALOG_REFRESH_INTERVAL_MS = 12 * 60 * 60_000
const DEFAULT_PROBE_TIMEOUT_MS = 30_000

/** Never default new sessions to host-side full access; ensure full-access is listed when auto is present. */
export function normalizeCatalogOptions(options: ConfigOption[]): ConfigOption[] {
  const stripped = options.map((o) => {
    if (o.id !== 'mode' || o.currentValue !== FULL_ACCESS) return o
    const fallback = o.options.some((x) => x.value === 'default')
      ? 'default'
      : (o.options.find((x) => x.value !== FULL_ACCESS)?.value ?? 'default')
    return { ...o, currentValue: fallback }
  })
  return withFullAccess(stripped, false)
}

/** IPC methods served here rather than by the SessionManager (see index.ts dispatch). */
export const HOST_METHODS = [
  'getSettings',
  'updateSettings',
  'agentInfo',
  'agyCli',
  'agyChangelog',
  'usageLog',
  'usageSnapshots',
  'logout',
  'authenticate',
  'openExternal',
  'authSelected',
  'appInfo',
  'runtimeCatalog',
  'refreshRuntimeCatalog',
  'setCatalogSurface',
  'agyUpgradeState',
  'acknowledgeAgyVersion',
  'saveAttachment',
  'searchFiles',
  'loginWithGoogle'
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
  private catalog: RuntimeCatalog | null
  private upgrade: AgyUpgradeInfo | null = null
  private versionNotice: AgyVersionNotice | null = null

  constructor(
    private readonly d: {
      settings: AppSettingsStore
      cli: Pick<AgyCli, 'run' | 'changelog'> & Partial<Pick<AgyCli, 'clearCache'>>
      broadcast: (e: HostBroadcast) => void
      applyTheme: (theme: AppSettings['theme']) => void
      usageLog?: { read(sinceMs: number): UsageEntry[] }
      usageSnapshots?: {
        record(s: UsageSnapshot): boolean
        read(sinceMs: number): UsageSnapshot[]
      }
      /** The live ACP client (null while agy is restarting). */
      acp?: () => {
        logout(): Promise<void>
        authenticate(methodId: string): Promise<void>
        newSession?: (
          cwd: string,
          mcpServers: McpServerSpec[],
          systemPromptAppend: string
        ) => Promise<SessionInit>
        closeSession?: (sessionId: string) => Promise<void>
        canCloseSession?: boolean
      } | null
      /** Neutral directory used for zero-quota ACP Runtime Catalog probes (agyHome). */
      probeCwd?: string
      /** Timeout for a single ACP Runtime Catalog probe (default 30 s). */
      probeTimeoutMs?: number
      /** Injectable clock for catalog refresh timing. */
      now?: () => number
      /** Opens a URL in the system browser (Electron shell.openExternal). */
      openExternal?: (url: string) => Promise<void>
      /** agy's own ~/.gemini/settings.json; only security.auth.selectedType is read. */
      authSettingsFile?: string
      appInfo?:
        { appVersion: string; agyPath: string } | (() => { appVersion: string; agyPath: string })
      /** Where pasted attachments are stored (userData/attachments). */
      attachmentsDir?: string
      /** Opens `agy acp --login` in its own console window (login-window.ts). */
      openLoginWindow?: () => { done: Promise<number | null>; close(): void }
      /** Restarts the ACP connection so it picks up a new login. */
      restartAgent?: () => Promise<void>
      /** Brings the app window to the front (the user is usually still in the browser). */
      focusApp?: () => void
    }
  ) {
    this.catalog = d.settings.get().lastCatalog ?? null
  }

  /** When agy was last seen logged out; older cached answers can't clear that. */
  private loggedOutAt = 0

  /** Whether a successful /usage response has been seen for the current login. */
  private hasGoodUsage = false

  /** The Google login running in its own window, if any. */
  private login: { stop(): void } | null = null

  getSettings(): AppSettings {
    return this.d.settings.get()
  }

  updateSettings(patch: SettingsPatch): AppSettings {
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
    if (loggedOut) this.loggedOutAt = Date.now()
    if (this.loggedOut === loggedOut) return
    this.loggedOut = loggedOut
    this.d.broadcast({ type: 'agent', info: this.info, loggedOut })
  }

  async agyCli(cmd: AgyCliCommand, force = false): Promise<AgyCliResult> {
    // Anything else would reach agy as a real prompt (quota, history): refuse it.
    if (
      !['usage', 'credits', 'config', 'permissions', 'hooks', 'skills', 'mcp', 'plugins'].includes(
        cmd
      )
    )
      throw new Error(`Not a read-only agy command: ${String(cmd)}`)
    const result = await this.d.cli.run(cmd, { force })
    if (cmd === 'usage' && result.ok) this.hasGoodUsage = true
    const keepCachedUsage = cmd === 'usage' && !result.ok && this.hasGoodUsage
    if (!keepCachedUsage) this.d.broadcast({ type: 'cli', result })
    if (cmd === 'mcp' || cmd === 'plugins') return result
    if (!result.ok && result.reason === 'logged-out') this.setLoggedOut(true)
    // A fresh answer means agy is logged in (e.g. after a login in a terminal). A cached one
    // from before a logout says nothing about now.
    if (result.ok && result.fetchedAt >= this.loggedOutAt) this.setLoggedOut(false)
    if (result.ok && cmd === 'usage') {
      try {
        const snap = snapshotFromUsage(result.data, result.fetchedAt)
        if (snap) this.d.usageSnapshots?.record(snap)
      } catch {
        /* a failed snapshot write must never break the /usage answer */
      }
    }
    return result
  }

  agyChangelog(): Promise<string> {
    return this.d.cli.changelog()
  }

  /**
   * Logs agy out on this whole machine. agy acts at once without checking anything, so the
   * renderer only calls this after the user confirmed in a dialog.
   */
  async logout(): Promise<void> {
    const acp = this.d.acp?.()
    if (!acp) throw new Error('agy is not running')
    await acp.logout()
    this.hasGoodUsage = false
    this.d.cli.clearCache?.() // cached quota / credits are from the old login
    this.setLoggedOut(true)
  }

  async authenticate(methodId: string): Promise<void> {
    const acp = this.d.acp?.()
    if (!acp) throw new Error('agy is not running')
    await acp.authenticate(methodId)
    this.setLoggedOut(false)
  }

  /**
   * Google login the way agy supports it for client apps: `agy acp --login` in its own window,
   * where the user opens the link and pastes the code. That window stays open as agy's CLI
   * afterwards, so the app checks the login with the quota-free `/credits` every 15 s; once it
   * works the window is closed and agy reconnected. 10 minutes at most.
   */
  async loginWithGoogle(): Promise<void> {
    if (this.login || !this.d.openLoginWindow) return
    const win = this.d.openLoginWindow()
    let stopped = false
    let checking = false
    const stop = (): void => {
      stopped = true
      clearInterval(poll)
      clearTimeout(limit)
      this.login = null
    }
    const loggedIn = async (): Promise<boolean> => {
      try {
        return (await this.agyCli('credits', true)).ok
      } catch {
        return false
      }
    }
    const succeed = async (): Promise<void> => {
      stop()
      // agy usually gets the login straight from the browser redirect, before the page even
      // shows a code: show the user it's done before their login window disappears.
      this.d.focusApp?.()
      win.close()
      try {
        await this.d.restartAgent?.()
      } catch {
        /* the banner already cleared; a later turn reconnects */
      }
      this.d.broadcast({ type: 'login', state: 'done' })
      void this.agyCli('usage', true).catch(() => {})
    }
    const poll = setInterval(() => {
      if (stopped || checking) return
      checking = true
      void loggedIn().then(async (yes) => {
        checking = false
        if (yes && !stopped) await succeed()
      })
    }, LOGIN_POLL_MS)
    const limit = setTimeout(() => {
      if (stopped) return
      stop()
      this.d.broadcast({ type: 'login', state: 'timeout' })
    }, LOGIN_LIMIT_MS)
    this.login = { stop }
    this.d.broadcast({ type: 'login', state: 'waiting' })
    void win.done.then(async () => {
      if (stopped) return // we closed it after a successful login, or gave up
      clearInterval(poll)
      if (await loggedIn()) await succeed()
      else {
        stop()
        this.d.broadcast({ type: 'login', state: 'failed' })
      }
    })
  }

  /** Only https links (e.g. agy's upgrade page) leave the app. */
  async openExternal(url: string): Promise<void> {
    if (!/^https:\/\//i.test(url)) throw new Error('Only https links can be opened')
    await this.d.openExternal?.(url)
  }

  /** The login method agy is set to use (`security.auth.selectedType`), if readable. */
  authSelected(): string | null {
    if (!this.d.authSettingsFile) return null
    try {
      const v = JSON.parse(readFileSync(this.d.authSettingsFile, 'utf8'))?.security?.auth
        ?.selectedType
      return typeof v === 'string' ? v : null
    } catch {
      return null
    }
  }

  /** Remember the tier agy last reported, for the account page before a session is open. */
  recordTier(tier: Tier): void {
    this.updateSettings({ lastTier: { ...tier, seenAt: Date.now() } })
  }

  /** A notification for this session was clicked: the renderer brings it to front. */
  activate(sessionId: string): void {
    this.d.broadcast({ type: 'activate', sessionId })
  }

  saveAttachment(name: string, mimeType: string, base64: string): Attachment {
    if (!this.d.attachmentsDir) throw new Error('No attachments folder')
    return saveAttachment(this.d.attachmentsDir, name, mimeType, base64)
  }

  /** Files under a session folder for an `@` reference. */
  searchFiles(cwd: string, query: string): Promise<string[]> {
    return searchFiles(cwd, query)
  }

  /** For the About page. */
  appInfo(): { appVersion: string; agyPath: string } {
    return typeof this.d.appInfo === 'function'
      ? this.d.appInfo()
      : (this.d.appInfo ?? { appVersion: '', agyPath: '' })
  }

  /** Current pending upgrade banner and unseen-version changelog notice state. */
  agyUpgradeState(): { upgrade: AgyUpgradeInfo | null; versionNotice: AgyVersionNotice | null } {
    return { upgrade: this.upgrade, versionNotice: this.versionNotice }
  }

  /** Update or clear the non-intrusive upgrade-available banner state. */
  setUpgradeAvailable(upgrade: AgyUpgradeInfo | null): void {
    const same =
      this.upgrade === upgrade ||
      (!!this.upgrade &&
        !!upgrade &&
        this.upgrade.currentVersion === upgrade.currentVersion &&
        this.upgrade.availableVersion === upgrade.availableVersion &&
        this.upgrade.availablePath === upgrade.availablePath)
    if (same) return
    this.upgrade = upgrade
    this.d.broadcast({ type: 'upgrade', upgrade })
  }

  /** Initialize lastSeenAgyVersion silently on first run, or show a one-time notice for newer versions. */
  recordActiveAgyVersion(version: string): AgyVersionNotice | null {
    const trimmed = version.trim()
    if (!trimmed) return this.versionNotice
    const prev = this.d.settings.get().lastSeenAgyVersion
    const prevTrimmed = prev?.trim() ?? ''
    const validPrev =
      prevTrimmed && parseAgyVersion(prevTrimmed) === prevTrimmed ? prevTrimmed : null
    if (!validPrev) {
      this.updateSettings({ lastSeenAgyVersion: trimmed })
      this.versionNotice = null
      this.d.broadcast({ type: 'version-notice', notice: null })
      return null
    }
    if (compareVersions(trimmed, validPrev) > 0) {
      this.versionNotice = { version: trimmed, previousVersion: validPrev }
      this.d.broadcast({ type: 'version-notice', notice: this.versionNotice })
      return this.versionNotice
    }
    this.versionNotice = null
    this.d.broadcast({ type: 'version-notice', notice: null })
    return null
  }

  /** Persist a seen agy Core version (never downgrading) and clear the matching notice. */
  acknowledgeAgyVersion(version: string): void {
    if (typeof version !== 'string') return
    const trimmed = version.trim()
    if (!trimmed) return
    const prev = this.d.settings.get().lastSeenAgyVersion
    const prevTrimmed = prev?.trim() ?? ''
    const validPrev =
      prevTrimmed && parseAgyVersion(prevTrimmed) === prevTrimmed ? prevTrimmed : null
    if (!validPrev || compareVersions(trimmed, validPrev) > 0) {
      this.updateSettings({ lastSeenAgyVersion: trimmed })
    }
    if (this.versionNotice && compareVersions(this.versionNotice.version, trimmed) <= 0) {
      this.versionNotice = null
      this.d.broadcast({ type: 'version-notice', notice: null })
    }
  }

  /** Shared live Runtime Catalog (falls back to persisted lastCatalog on startup). */
  runtimeCatalog(): RuntimeCatalog | null {
    return this.catalog
  }

  /** Track whether the renderer is on an idle surface (welcome/settings) or an active session. */
  setCatalogSurface(surface: CatalogSurface): void {
    if (surface !== 'welcome' && surface !== 'settings' && surface !== 'session')
      throw new Error(`Invalid catalog surface: ${String(surface)}`)
    this.surface = surface
  }

  private surface: CatalogSurface = 'welcome'
  private inFlightProbe: {
    acp: object
    promise: Promise<{ catalog: RuntimeCatalog | null; ok: boolean }>
  } | null = null
  private probeGen = 0

  /** Write back live options/tier/commands into the shared Runtime Catalog. */
  recordCatalog(update: {
    configOptions?: ConfigOption[]
    tier?: Tier
    commands?: SlashCommand[]
  }): RuntimeCatalog | null {
    const now = (this.d.now ?? Date.now)()
    if (Array.isArray(update.configOptions) && update.configOptions.length > 0) {
      const configOptions = normalizeCatalogOptions(update.configOptions)
      const tier = update.tier ?? this.catalog?.tier
      const commands =
        update.commands ?? this.catalog?.commands ?? this.d.settings.get().lastCommands
      const next: RuntimeCatalog = {
        configOptions,
        ...(tier ? { tier } : {}),
        ...(commands?.length ? { commands } : {}),
        fetchedAt: now
      }
      this.catalog = next
      const settings = this.d.settings.patch({
        lastCatalog: next,
        ...(update.tier ? { lastTier: { ...update.tier, seenAt: now } } : {}),
        ...(update.commands?.length ? { lastCommands: update.commands } : {})
      })
      if (update.tier || update.commands?.length) this.d.broadcast({ type: 'settings', settings })
      this.d.broadcast({ type: 'catalog', catalog: next })
      return next
    }
    if (Array.isArray(update.commands) && update.commands.length > 0) {
      const settings = this.d.settings.patch({
        lastCommands: update.commands,
        ...(this.catalog ? { lastCatalog: { ...this.catalog, commands: update.commands } } : {})
      })
      this.d.broadcast({ type: 'settings', settings })
      if (this.catalog) {
        this.catalog = { ...this.catalog, commands: update.commands }
        this.d.broadcast({ type: 'catalog', catalog: this.catalog })
      }
    }
    return this.catalog
  }

  /** Lazily refresh the Runtime Catalog on window focus/wake after 12 hours on idle surfaces. */
  async onForeground(): Promise<RuntimeCatalog | null> {
    if (this.surface !== 'welcome' && this.surface !== 'settings') return this.catalog
    const now = (this.d.now ?? Date.now)()
    if (this.catalog && now - this.catalog.fetchedAt < CATALOG_REFRESH_INTERVAL_MS)
      return this.catalog
    return this.probeCatalog()
  }

  /** Single-shot zero-quota ACP probe: session/new with empty MCP list, then session/close. */
  probeCatalog(): Promise<RuntimeCatalog | null> {
    return this.runProbeCatalog().then((r) => r.catalog)
  }

  /** Forces both a fresh ACP Runtime Catalog probe and a forced /usage refresh. */
  async refreshRuntimeCatalog(): Promise<RefreshCatalogResult> {
    const now = (this.d.now ?? Date.now)()
    const usagePromise = this.agyCli('usage', true).catch((e: unknown): AgyCliResult => ({
      ok: false,
      command: 'usage',
      reason: 'failed',
      text: e instanceof Error ? e.message : String(e),
      fetchedAt: now
    }))
    const [probe, usage] = await Promise.all([this.runProbeCatalog(), usagePromise])
    return {
      catalog: probe.catalog,
      usage,
      ok: probe.ok && usage.ok
    }
  }

  private runProbeCatalog(): Promise<{ catalog: RuntimeCatalog | null; ok: boolean }> {
    const acp = this.d.acp?.()
    if (!acp || typeof acp.newSession !== 'function')
      return Promise.resolve({ catalog: this.catalog, ok: false })
    if (this.inFlightProbe && this.inFlightProbe.acp === acp) return this.inFlightProbe.promise
    const gen = ++this.probeGen
    const timeoutMs = this.d.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS
    const promise = (async (): Promise<{ catalog: RuntimeCatalog | null; ok: boolean }> => {
      let timedOut = false
      let timer: ReturnType<typeof setTimeout> | undefined
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          timedOut = true
          reject(new Error('Runtime catalog probe timed out'))
        }, timeoutMs)
        timer.unref?.()
      })
      const run = acp.newSession!(this.d.probeCwd ?? process.cwd(), [], '').then(async (init) => {
        try {
          return init
        } finally {
          if (acp.canCloseSession && typeof acp.closeSession === 'function') {
            await acp.closeSession(init.sessionId).catch(() => {})
          }
        }
      })
      run.catch(() => {})
      try {
        const init = await Promise.race([run, timeout])
        if (timedOut || gen !== this.probeGen || !init.configOptions?.length)
          return { catalog: this.catalog, ok: false }
        const next = this.recordCatalog({
          configOptions: init.configOptions,
          ...(init.tier ? { tier: init.tier } : {})
        })
        return { catalog: next, ok: true }
      } catch {
        return { catalog: this.catalog, ok: false }
      } finally {
        clearTimeout(timer)
      }
    })().finally(() => {
      if (this.inFlightProbe?.promise === promise) this.inFlightProbe = null
    })
    this.inFlightProbe = { acp, promise }
    return promise
  }

  /** Session events the host reacts to: a finished turn changes the quota, so refresh it. */
  onManagerEvent(e: ManagerEvent): void {
    if (e.type === 'host' && e.event.kind === 'turn_end') void this.agyCli('usage', true)
  }

  /** Local /usage snapshots of the last `days` days (quota trend). */
  usageSnapshots(days: number): UsageSnapshot[] {
    return this.d.usageSnapshots?.read(Date.now() - days * 86_400_000) ?? []
  }

  /** The app's own turn log for the last `days` days (usage page). */
  usageLog(days: number): UsageEntry[] {
    return this.d.usageLog?.read(Date.now() - days * 86_400_000) ?? []
  }
}
