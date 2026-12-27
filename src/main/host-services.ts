import { readFileSync } from 'node:fs'
import { stripVTControlCharacters } from 'node:util'
import { saveAttachment } from './attachments'
import { FileSearchIndex } from './file-search'
import { maskText } from './mcp-mask'
import type { AgyCli } from './agy/agy-cli'
import { compareVersions, parseAgyVersion } from './agy/locate'
import type { AppSettingsStore } from './app-settings'
import {
  mergeAcpQuotaIntoUsage,
  parseUsage,
  type AgyCliCommand,
  type AgyCliResult
} from '../shared/agy-cli-data'
import type { AppSettings, SettingsPatch } from '../shared/app-settings'
import { FULL_ACCESS, withFullAccess } from './full-access'
import type {
  AccountQuotaRefreshState,
  CatalogSurface,
  HostBroadcast,
  RefreshCatalogResult
} from '../shared/ipc-contract'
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
export const QUOTA_IDLE_EVICT_MS = 15 * 60_000
export const QUOTA_FOREGROUND_COOLDOWN_MS = 60_000
const DEFAULT_PROBE_TIMEOUT_MS = 30_000
const USAGE_COMMANDS_WAIT_MS = 800
const USAGE_CAPTURE_LIMIT = 64 * 1024
const USAGE_RAW_CAPTURE_LIMIT = 256 * 1024
const MAX_RECENT_COMMAND_ADS = 4
const sanitizeUsageText = (raw: string): string =>
  maskText(stripVTControlCharacters(raw)).slice(0, USAGE_CAPTURE_LIMIT)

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
  'refreshAccountQuota',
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
  private readonly fileSearch = new FileSearchIndex()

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
        resumeSession?: (
          sessionId: string,
          cwd: string,
          mcpServers: McpServerSpec[],
          systemPromptAppend: string
        ) => Promise<SessionInit>
        prompt?: (sessionId: string, content: string) => Promise<unknown>
        closeSession?: (sessionId: string) => Promise<void>
        canCloseSession?: boolean
        canResumeSession?: boolean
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
    const savedQuota = d.settings.get().lastQuota
    if (savedQuota) {
      this.latestUsage = {
        ok: true,
        command: 'usage',
        data: savedQuota.data,
        text: savedQuota.text,
        fetchedAt: savedQuota.fetchedAt
      }
      this.hasGoodUsage = true
      this.hydratedUsageOnly = true
    }
  }

  /** When agy was last seen logged out; older cached answers can't clear that. */
  private loggedOutAt = 0

  /** Whether a successful /usage response has been seen for the current login. */
  private hasGoodUsage = false
  private hydratedUsageOnly = false
  private latestUsage: Extract<AgyCliResult, { ok: true }> | null = null
  private quotaRefreshState: AccountQuotaRefreshState = 'idle'
  private quotaGen = 0
  private fastQuotaSeq = 0
  private inFlightQuota: Promise<AgyCliResult> | null = null
  private pendingForceQuota: Promise<AgyCliResult> | null = null
  private pendingForceCli = false
  private utilitySessionId: string | null = null
  private utilityAcp: {
    closeSession?: (sessionId: string) => Promise<void>
    canCloseSession?: boolean
  } | null = null
  private utilityHasUsageCmd: boolean | null = null
  private readonly recentCommandAds = new Map<string, boolean>()
  private readonly commandsWaiters = new Set<() => void>()
  private capturingUsage = false
  private usageCaptureBuf = ''
  private idleTimer: ReturnType<typeof setTimeout> | null = null

  /** The Google login running in its own window, if any. */
  private login: { stop(): void } | null = null

  private now(): number {
    return (this.d.now ?? Date.now)()
  }

  private setQuotaRefreshState(state: AccountQuotaRefreshState): void {
    if (this.quotaRefreshState === state) return
    this.quotaRefreshState = state
    this.d.broadcast({ type: 'quota-refresh', state })
  }

  private latestUsageResult(): AgyCliResult {
    if (this.latestUsage) return this.latestUsage
    return { ok: false, command: 'usage', reason: 'failed', text: '', fetchedAt: this.now() }
  }

  private recordSuccessfulUsage(result: Extract<AgyCliResult, { ok: true }>, gen: number): void {
    if (gen !== this.quotaGen) return
    this.hasGoodUsage = true
    this.hydratedUsageOnly = false
    this.latestUsage = result
    if (parseUsage(result.data)) {
      this.d.settings.patch({
        lastQuota: {
          data: result.data,
          text: sanitizeUsageText(result.text),
          fetchedAt: result.fetchedAt
        }
      })
    }
    try {
      const snap = snapshotFromUsage(result.data, result.fetchedAt)
      if (snap) this.d.usageSnapshots?.record(snap)
    } catch {
      /* a failed snapshot write must never break the /usage answer */
    }
  }

  private clearQuotaState(): void {
    this.quotaGen++
    this.hasGoodUsage = false
    this.hydratedUsageOnly = false
    this.latestUsage = null
    this.inFlightQuota = null
    this.pendingForceQuota = null
    this.pendingForceCli = false
    this.evictUtilitySession()
    this.setQuotaRefreshState('idle')
    this.d.settings.patch({ lastQuota: undefined, quotaProbeSessionId: undefined })
    this.d.cli.clearCache?.()
  }

  private scheduleIdleEvict(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    if (!this.utilitySessionId) {
      this.idleTimer = null
      return
    }
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null
      this.evictUtilitySession()
    }, QUOTA_IDLE_EVICT_MS)
    this.idleTimer.unref?.()
  }

  private resolveCommandsWaiters(): void {
    for (const resolve of this.commandsWaiters) resolve()
    this.commandsWaiters.clear()
  }

  private evictUtilitySession(): void {
    this.utilityGen++
    this.inFlightUtilityProbe = null
    if (this.idleTimer) {
      clearTimeout(this.idleTimer)
      this.idleTimer = null
    }
    const sid = this.utilitySessionId
    const acp = this.utilityAcp
    this.utilitySessionId = null
    this.utilityAcp = null
    this.utilityHasUsageCmd = null
    this.recentCommandAds.clear()
    this.capturingUsage = false
    this.usageCaptureBuf = ''
    this.resolveCommandsWaiters()
    if (sid && acp?.canCloseSession && typeof acp.closeSession === 'function') {
      void acp.closeSession(sid).catch(() => {})
    }
  }

  /** Receives ACP session/update notifications for the hidden utility session. */
  onAcpUpdate(sessionId: string, update: { sessionUpdate: string; [k: string]: unknown }): void {
    if (
      update.sessionUpdate === 'available_commands_update' &&
      Array.isArray(update.availableCommands)
    ) {
      const hasUsage = update.availableCommands.some(
        (c) => typeof c === 'object' && c !== null && (c as { name?: unknown }).name === 'usage'
      )
      if (this.utilitySessionId === sessionId) {
        this.utilityHasUsageCmd = hasUsage
        this.resolveCommandsWaiters()
      } else if (this.utilitySessionId === null) {
        if (this.recentCommandAds.size >= MAX_RECENT_COMMAND_ADS) {
          const oldest = this.recentCommandAds.keys().next().value
          if (oldest !== undefined) this.recentCommandAds.delete(oldest)
        }
        this.recentCommandAds.set(sessionId, hasUsage)
      }
      return
    }
    if (
      update.sessionUpdate === 'agent_message_chunk' &&
      this.capturingUsage &&
      sessionId === this.utilitySessionId
    ) {
      const content = update.content as { type?: unknown; text?: unknown } | undefined
      if (
        content &&
        (content.type === undefined || content.type === 'text') &&
        typeof content.text === 'string'
      ) {
        const remaining = USAGE_RAW_CAPTURE_LIMIT - this.usageCaptureBuf.length
        if (remaining > 0) this.usageCaptureBuf += content.text.slice(0, remaining)
      }
    }
  }

  /** Closes the hidden warm utility session when minimized to tray; keeps quotaProbeSessionId. */
  onWindowHide(): void {
    this.evictUtilitySession()
  }

  /** Drops cached file-search entries/watchers for the closed or archived session's roots. */
  forgetSession(
    _sessionId: string,
    roots: readonly string[] = [],
    activeRoots: readonly string[] = []
  ): void {
    if (roots.length > 0) this.fileSearch.forgetRoots(roots, activeRoots)
  }

  /** Symmetric teardown across agy Core reloads; keeps quotaProbeSessionId and cached quota. */
  resetAgent(): void {
    this.quotaGen++
    this.probeGen++
    this.inFlightQuota = null
    this.pendingForceQuota = null
    this.pendingForceCli = false
    this.inFlightCatalogProbe = null
    this.fileSearch.reset()
    this.evictUtilitySession()
    this.setQuotaRefreshState('idle')
  }

  /** Final teardown on app quit; closes utility session, file-search watchers, and idle timers. */
  dispose(): void {
    this.fileSearch.dispose()
    this.resetAgent()
  }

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
    if (cmd === 'usage' && !force && this.hydratedUsageOnly && this.latestUsage) {
      return this.latestUsage
    }
    const gen = this.quotaGen
    const startFastSeq = this.fastQuotaSeq
    const keepCachedUsageBefore = cmd === 'usage' && this.hasGoodUsage
    const result = await this.d.cli.run(cmd, { force })
    if (cmd === 'mcp' || cmd === 'plugins') {
      this.d.broadcast({ type: 'cli', result })
      return result
    }
    if (cmd === 'usage' && gen !== this.quotaGen) {
      return result
    }
    const isAccountError =
      !result.ok &&
      (result.reason === 'logged-out' || (cmd === 'usage' && result.reason === 'no-account-quota'))
    if (isAccountError) {
      this.clearQuotaState()
      if (result.reason === 'logged-out') this.setLoggedOut(true)
    } else if (cmd === 'usage' && result.ok) {
      // Never let a slower CLI response overwrite a fresher fast ACP /usage reading.
      if (
        this.fastQuotaSeq !== startFastSeq &&
        this.latestUsage?.ok &&
        !this.hydratedUsageOnly &&
        parseUsage(this.latestUsage.data)
      ) {
        return this.latestUsage
      }
      this.recordSuccessfulUsage(result, gen)
    }
    const keepCachedUsage =
      cmd === 'usage' && !result.ok && !isAccountError && keepCachedUsageBefore
    if (!keepCachedUsage) this.d.broadcast({ type: 'cli', result })
    // A fresh answer means agy is logged in (e.g. after a login in a terminal). A cached one
    // from before a logout says nothing about now.
    if (result.ok && result.fetchedAt >= this.loggedOutAt) this.setLoggedOut(false)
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
    this.clearQuotaState()
    this.setLoggedOut(true)
  }

  async authenticate(methodId: string): Promise<void> {
    const acp = this.d.acp?.()
    if (!acp) throw new Error('agy is not running')
    await acp.authenticate(methodId)
    this.clearQuotaState()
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
      this.clearQuotaState()
      this.d.broadcast({ type: 'login', state: 'done' })
      void this.syncAccountQuotaFromCli().catch(() => {})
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

  /** Files under a session's Workspace Scope (primary cwd + additionalDirectories) for `@` references. */
  searchFiles(cwd: string, query: string, additionalDirectories?: string[]): Promise<string[]> {
    return this.fileSearch.search(cwd, query, { additionalDirectories })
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
  private inFlightCatalogProbe: {
    acp: object
    promise: Promise<{ catalog: RuntimeCatalog | null; ok: boolean }>
  } | null = null
  private inFlightUtilityProbe: {
    acp: object
    promise: Promise<{ catalog: RuntimeCatalog | null; ok: boolean }>
  } | null = null
  private probeGen = 0
  private utilityGen = 0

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

  /** Lazily refresh Runtime Catalog (12 h, welcome/settings) and Account Quota (60 s cooldown). */
  async onForeground(): Promise<RuntimeCatalog | null> {
    const now = this.now()
    if (
      !this.loggedOut &&
      (!this.latestUsage || now - this.latestUsage.fetchedAt >= QUOTA_FOREGROUND_COOLDOWN_MS)
    ) {
      void this.refreshAccountQuota(false)
    }
    if (this.surface !== 'welcome' && this.surface !== 'settings') return this.catalog
    if (this.catalog && now - this.catalog.fetchedAt < CATALOG_REFRESH_INTERVAL_MS)
      return this.catalog
    return this.probeCatalog()
  }

  /**
   * Warms (or reuses) the single hidden zero-MCP ACP utility session via `session/resume`
   * (falling back to `session/new`), populates Runtime Catalog, and defers `session/close` until
   * 15 minutes of inactivity or tray hide.
   */
  probeCatalog(): Promise<RuntimeCatalog | null> {
    return this.runProbeCatalog().then((r) => r.catalog)
  }

  /** Forces a fresh ACP Runtime Catalog probe (decoupled from Account Quota). */
  async refreshRuntimeCatalog(): Promise<RefreshCatalogResult> {
    const probe = await this.runProbeCatalog()
    return {
      catalog: probe.catalog,
      usage: this.latestUsageResult(),
      ok: probe.ok
    }
  }

  /**
   * Fast hybrid Account Quota refresh: runs zero-quota ACP `/usage` on the warm utility session
   * only when `available_commands_update` advertises `usage` and a structured base mapping exists;
   * automatically falls back to structured JSON CLI otherwise.
   */
  refreshAccountQuota(force = true): Promise<AgyCliResult> {
    return this.requestQuotaRefresh(force, false)
  }

  /** Host-only coordinated structured JSON CLI sync (used on startup, reload, and login). */
  syncAccountQuotaFromCli(): Promise<AgyCliResult> {
    return this.requestQuotaRefresh(true, true)
  }

  private requestQuotaRefresh(force: boolean, forceCli: boolean): Promise<AgyCliResult> {
    const running = this.inFlightQuota
    if (!force && running) return running
    if (running) {
      if (forceCli) this.pendingForceCli = true
      if (this.pendingForceQuota) return this.pendingForceQuota
      const gen = this.quotaGen
      const next: Promise<AgyCliResult> = running
        .catch(() => undefined)
        .then((): Promise<AgyCliResult> | AgyCliResult => {
          const useCli = this.pendingForceCli
          if (this.pendingForceQuota === next) {
            this.pendingForceQuota = null
            this.pendingForceCli = false
          }
          if (gen !== this.quotaGen) {
            return {
              ok: false,
              command: 'usage',
              reason: 'failed',
              text: '',
              fetchedAt: this.now()
            }
          }
          return this.startQuotaRefresh(useCli)
        })
      this.pendingForceQuota = next
      return next
    }
    return this.startQuotaRefresh(forceCli)
  }

  private startQuotaRefresh(forceCli: boolean): Promise<AgyCliResult> {
    const gen = this.quotaGen
    const p = this.executeQuotaRefresh(gen, forceCli).finally(() => {
      if (this.inFlightQuota === p) this.inFlightQuota = null
    })
    this.inFlightQuota = p
    return p
  }

  private async waitForUsageCommand(): Promise<boolean> {
    if (this.utilityHasUsageCmd !== null) return this.utilityHasUsageCmd
    await new Promise<void>((resolve) => {
      let done = false
      const finish = (): void => {
        if (done) return
        done = true
        clearTimeout(timer)
        this.commandsWaiters.delete(finish)
        resolve()
      }
      const timer = setTimeout(finish, USAGE_COMMANDS_WAIT_MS)
      timer.unref?.()
      this.commandsWaiters.add(finish)
    })
    return this.utilityHasUsageCmd === true
  }

  private async executeQuotaRefresh(gen: number, forceCli: boolean): Promise<AgyCliResult> {
    const startFastSeq = this.fastQuotaSeq
    this.setQuotaRefreshState('refreshing')
    if (!forceCli) {
      const fast = await this.tryFastAcpUsage(gen)
      if (fast) return fast
    }

    if (gen !== this.quotaGen) {
      return {
        ok: false,
        command: 'usage',
        reason: 'failed',
        text: '',
        fetchedAt: this.now()
      }
    }
    try {
      const result = await this.agyCli('usage', true)
      if (gen === this.quotaGen && this.fastQuotaSeq === startFastSeq) {
        this.setQuotaRefreshState(result.ok ? 'idle' : 'error')
      }
      return result
    } catch (e) {
      const result: AgyCliResult = {
        ok: false,
        command: 'usage',
        reason: 'failed',
        text: e instanceof Error ? e.message : String(e),
        fetchedAt: this.now()
      }
      if (gen === this.quotaGen && this.fastQuotaSeq === startFastSeq) {
        this.setQuotaRefreshState('error')
      }
      return result
    }
  }

  private async tryFastAcpUsage(gen: number): Promise<AgyCliResult | null> {
    if (this.loggedOut) return null
    const acp = this.d.acp?.()
    if (!acp || typeof acp.prompt !== 'function') return null
    if (!this.latestUsage?.ok || !parseUsage(this.latestUsage.data)) return null

    if (!this.utilitySessionId || this.utilityAcp !== acp) {
      await this.warmUtilitySession(acp)
      if (gen !== this.quotaGen || !this.utilitySessionId || this.utilityAcp !== acp) return null
    }
    const sid = this.utilitySessionId
    const hasUsageCmd = await this.waitForUsageCommand()
    if (
      !hasUsageCmd ||
      gen !== this.quotaGen ||
      this.utilitySessionId !== sid ||
      this.utilityAcp !== acp
    ) {
      return null
    }

    if (this.idleTimer) {
      clearTimeout(this.idleTimer)
      this.idleTimer = null
    }
    const timeoutMs = this.d.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS
    let timer: ReturnType<typeof setTimeout> | undefined
    this.usageCaptureBuf = ''
    this.capturingUsage = true
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('ACP /usage timed out')), timeoutMs)
        timer.unref?.()
      })
      const run = acp.prompt(sid, '/usage')
      run.catch(() => {})
      await Promise.race([run, timeout])
    } catch {
      this.usageCaptureBuf = ''
      this.evictUtilitySession()
      return null
    } finally {
      if (timer) clearTimeout(timer)
      this.capturingUsage = false
      if (this.utilitySessionId === sid) this.scheduleIdleEvict()
    }

    const captured = sanitizeUsageText(this.usageCaptureBuf)
    this.usageCaptureBuf = ''
    if (gen !== this.quotaGen || !this.latestUsage?.ok) return null
    const now = this.now()
    const merged = mergeAcpQuotaIntoUsage(this.latestUsage.data, captured, now)
    if (!merged.ok) return null

    const result: Extract<AgyCliResult, { ok: true }> = {
      ok: true,
      command: 'usage',
      data: merged.data,
      text: merged.text,
      fetchedAt: now
    }
    this.fastQuotaSeq++
    this.recordSuccessfulUsage(result, gen)
    this.d.broadcast({ type: 'cli', result })
    this.setQuotaRefreshState('idle')
    return result
  }

  /**
   * Merges in-session `/usage` Markdown directly into the shared Account Quota state.
   * Falls back to a forced host refresh when parsing or group matching fails.
   */
  ingestSessionUsageMarkdown(markdown: string, fetchedAt?: number): boolean {
    const at = fetchedAt ?? this.now()
    const base = this.latestUsage?.ok ? this.latestUsage.data : null
    const merged = mergeAcpQuotaIntoUsage(base, sanitizeUsageText(markdown), at)
    if (!merged.ok) {
      void this.refreshAccountQuota(true)
      return false
    }
    const result: Extract<AgyCliResult, { ok: true }> = {
      ok: true,
      command: 'usage',
      data: merged.data,
      text: merged.text,
      fetchedAt: at
    }
    this.fastQuotaSeq++
    this.recordSuccessfulUsage(result, this.quotaGen)
    this.d.broadcast({ type: 'cli', result })
    this.setQuotaRefreshState('idle')
    return true
  }

  private runProbeCatalog(): Promise<{ catalog: RuntimeCatalog | null; ok: boolean }> {
    const acp = this.d.acp?.()
    if (!acp || (typeof acp.newSession !== 'function' && typeof acp.resumeSession !== 'function')) {
      return Promise.resolve({ catalog: this.catalog, ok: false })
    }
    // If the utility session is already warm on this ACP instance, run a one-shot probe + close
    // so manual/12h catalog refreshes never disturb the warm quota worker.
    if (this.utilitySessionId && this.utilityAcp === acp && typeof acp.newSession === 'function') {
      return this.runOneShotCatalogProbe(acp)
    }
    return this.warmUtilitySession(acp)
  }

  private runOneShotCatalogProbe(
    acp: NonNullable<ReturnType<NonNullable<HostServices['d']['acp']>>>
  ): Promise<{ catalog: RuntimeCatalog | null; ok: boolean }> {
    if (this.inFlightCatalogProbe && this.inFlightCatalogProbe.acp === acp) {
      return this.inFlightCatalogProbe.promise
    }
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
      if (this.inFlightCatalogProbe?.promise === promise) this.inFlightCatalogProbe = null
    })
    this.inFlightCatalogProbe = { acp, promise }
    return promise
  }

  private warmUtilitySession(
    acp: NonNullable<ReturnType<NonNullable<HostServices['d']['acp']>>>
  ): Promise<{ catalog: RuntimeCatalog | null; ok: boolean }> {
    if (this.inFlightUtilityProbe && this.inFlightUtilityProbe.acp === acp) {
      return this.inFlightUtilityProbe.promise
    }
    const gen = ++this.utilityGen
    const timeoutMs = this.d.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS
    const cwd = this.d.probeCwd ?? process.cwd()
    const savedId = this.d.settings.get().quotaProbeSessionId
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
      const openSession = async (): Promise<SessionInit> => {
        if (savedId && acp.canResumeSession && typeof acp.resumeSession === 'function') {
          try {
            return await acp.resumeSession(savedId, cwd, [], '')
          } catch {
            if (typeof acp.newSession !== 'function') throw new Error('resume failed')
            return acp.newSession(cwd, [], '')
          }
        }
        if (typeof acp.newSession !== 'function') throw new Error('newSession unavailable')
        return acp.newSession(cwd, [], '')
      }
      const run = openSession().then(async (init) => {
        if (timedOut || gen !== this.utilityGen || this.d.acp?.() !== acp) {
          if (acp.canCloseSession && typeof acp.closeSession === 'function') {
            await acp.closeSession(init.sessionId).catch(() => {})
          }
        }
        return init
      })
      run.catch(() => {})
      try {
        const init = await Promise.race([run, timeout])
        if (timedOut || gen !== this.utilityGen || this.d.acp?.() !== acp) {
          return { catalog: this.catalog, ok: false }
        }
        this.utilitySessionId = init.sessionId
        this.utilityAcp = acp
        if (this.recentCommandAds.has(init.sessionId)) {
          this.utilityHasUsageCmd = this.recentCommandAds.get(init.sessionId)!
          this.recentCommandAds.delete(init.sessionId)
        } else {
          this.utilityHasUsageCmd = null
        }
        if (init.sessionId && init.sessionId !== savedId) {
          this.d.settings.patch({ quotaProbeSessionId: init.sessionId })
        }
        this.scheduleIdleEvict()
        if (!init.configOptions?.length) return { catalog: this.catalog, ok: false }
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
      if (this.inFlightUtilityProbe?.promise === promise) this.inFlightUtilityProbe = null
    })
    this.inFlightUtilityProbe = { acp, promise }
    return promise
  }

  /** Session events the host reacts to: ingest in-session `/usage` output or refresh quota on normal turn end. */
  onManagerEvent(e: ManagerEvent): void {
    if (e.type !== 'host' || e.event.kind !== 'turn_end') return
    if (typeof e.event.usageCommandText === 'string' && e.event.usageCommandText.length > 0) {
      void this.ingestSessionUsageMarkdown(e.event.usageCommandText)
      return
    }
    if (e.event.skipQuotaRefresh) return
    void this.refreshAccountQuota(true)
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
