import { useCallback, useEffect, useRef, useState } from 'react'
import type { AgyCliCommand, AgyCliResult } from '../../shared/agy-cli-data'
import {
  DEFAULT_SETTINGS,
  sanitizeNewSession,
  type AppSettings,
  type SettingsPatch
} from '../../shared/app-settings'
import type {
  AccountQuotaRefreshState,
  AgyApi,
  RefreshCatalogResult
} from '../../shared/ipc-contract'
import type {
  AgentInfo,
  AgyUpgradeInfo,
  AgyVersionNotice,
  RuntimeCatalog
} from '../../shared/types'

export type CatalogRefreshState = 'idle' | 'refreshing' | 'error'

/** Retain cached quota only across transient errors; clear on account-level changes. */
function keepCachedUsage(next: AgyCliResult, prev: AgyCliResult | undefined): boolean {
  if (next.ok || !prev?.ok) return false
  return next.reason !== 'logged-out' && next.reason !== 'no-account-quota'
}

export interface HostState {
  settings: AppSettings
  /** The settings file has been read (before that `settings` are the defaults). */
  loaded: boolean
  updateSettings(patch: SettingsPatch): Promise<void>
  agent: { info: AgentInfo | null; loggedOut: boolean }
  /** Shared live Runtime Catalog (options, tier, commands, fetchedAt). */
  catalog: RuntimeCatalog | null
  /** Latest manual refresh state for the Runtime Catalog probe. */
  catalogRefresh: { state: CatalogRefreshState }
  /** Forces a fresh ACP Runtime Catalog probe (decoupled from Account Quota). */
  refreshCatalog(): Promise<RefreshCatalogResult>
  /** Shared refresh state for Account Quota across Welcome, QuotaRing, and Settings › Usage. */
  quotaRefresh: { state: AccountQuotaRefreshState }
  /** Refreshes Account Quota via the fast hybrid path. */
  refreshQuota(force?: boolean): Promise<AgyCliResult>
  /** Pending agy Core upgrade when active work prevented silent reload. */
  upgrade?: AgyUpgradeInfo | null
  /** One-time notice for a previously unseen strictly newer agy Core version. */
  versionNotice?: AgyVersionNotice | null
  acknowledgeVersion?: (version: string) => Promise<void>
  /** Latest result per read-only agy command. */
  cli: Partial<Record<AgyCliCommand, AgyCliResult>>
  refreshCli(cmd: AgyCliCommand, force?: boolean): Promise<void>
  /** Progress of a Google login running in agy's own window (null when none was started). */
  login?: 'waiting' | 'done' | 'failed' | 'timeout' | null
}

/** Choices older builds kept in localStorage; moved into the settings file once. */
function legacyPatch(current: AppSettings): Partial<AppSettings> {
  const patch: Partial<AppSettings> = {}
  try {
    const lang = localStorage.getItem('ui.lang')
    if ((lang === 'zh' || lang === 'en') && current.lang === 'system') patch.lang = lang
    const raw = localStorage.getItem('welcome.config')
    if (raw && Object.keys(current.newSession).length === 0) {
      const ns = sanitizeNewSession(JSON.parse(raw))
      if (Object.keys(ns).length) patch.newSession = ns
    }
  } catch {
    /* unreadable storage: nothing to move */
  }
  return patch
}
function dropLegacy(): void {
  try {
    localStorage.removeItem('ui.lang')
    localStorage.removeItem('welcome.config')
  } catch {
    /* ignore */
  }
}

/** App-wide state from the main process: preferences, agent info, read-only agy results. */
export function useHost(api: AgyApi): HostState {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS)
  const [loaded, setLoaded] = useState(false)
  const [agent, setAgent] = useState<HostState['agent']>({ info: null, loggedOut: false })
  const [catalog, setCatalog] = useState<RuntimeCatalog | null>(null)
  const [catalogRefresh, setCatalogRefresh] = useState<HostState['catalogRefresh']>({
    state: 'idle'
  })
  const [quotaRefresh, setQuotaRefresh] = useState<HostState['quotaRefresh']>({ state: 'idle' })
  const [upgrade, setUpgrade] = useState<AgyUpgradeInfo | null>(null)
  const [versionNotice, setVersionNotice] = useState<AgyVersionNotice | null>(null)
  const [cli, setCli] = useState<HostState['cli']>({})
  const [login, setLogin] = useState<HostState['login']>(null)
  const refreshSeq = useRef(0)
  const catalogSeq = useRef(0)
  const quotaRefreshSeq = useRef(0)
  const usageSeq = useRef(0)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  useEffect(() => {
    let live = true
    let sawUpgrade = false
    let sawNotice = false
    const off = api.onHost((e) => {
      if (e.type === 'settings') setSettings(e.settings)
      else if (e.type === 'agent') setAgent({ info: e.info, loggedOut: e.loggedOut })
      else if (e.type === 'catalog') {
        catalogSeq.current++
        setCatalog(e.catalog)
      } else if (e.type === 'upgrade') {
        sawUpgrade = true
        setUpgrade(e.upgrade)
      } else if (e.type === 'version-notice') {
        sawNotice = true
        setVersionNotice(e.notice)
      } else if (e.type === 'quota-refresh') {
        setQuotaRefresh({ state: e.state })
      } else if (e.type === 'cli') {
        if (e.result.command === 'usage') usageSeq.current++
        setCli((prev) =>
          e.result.command === 'usage' && keepCachedUsage(e.result, prev.usage)
            ? prev
            : { ...prev, [e.result.command]: e.result }
        )
      } else if (e.type === 'login') setLogin(e.state)
    })
    void (async () => {
      try {
        let s = await api.getSettings()
        const patch = legacyPatch(s)
        if (Object.keys(patch).length) s = await api.updateSettings(patch)
        dropLegacy()
        if (!live) return
        setSettings(s)
      } catch {
        /* keep defaults */
      }
      if (live) setLoaded(true)
      try {
        const a = await api.agentInfo()
        if (live) setAgent(a)
      } catch {
        /* agent state arrives by broadcast */
      }
      try {
        const c = await api.runtimeCatalog()
        if (live && c) setCatalog((prev) => prev ?? c)
      } catch {
        /* catalog updates arrive by broadcast */
      }
      try {
        const state = await api.agyUpgradeState()
        if (live && state) {
          if (!sawUpgrade) setUpgrade(state.upgrade)
          if (!sawNotice) setVersionNotice(state.versionNotice)
        }
      } catch {
        /* upgrade and notice updates arrive by broadcast */
      }
      // The startup /usage broadcast may have gone out before this window listened (or it
      // reloaded): ask once; the main process answers from its cache when it can.
      try {
        const usage = await api.agyCli('usage', false)
        if (live) setCli((prev) => ({ ...prev, usage: prev.usage ?? usage }))
      } catch {
        /* the composer just shows no quota figure */
      }
    })()
    return () => {
      live = false
      off()
    }
  }, [api])

  const updateSettings = useCallback(
    async (patch: SettingsPatch) => setSettings(await api.updateSettings(patch)),
    [api]
  )
  const refreshCli = useCallback(
    async (cmd: AgyCliCommand, force = false) => {
      const r = await api.agyCli(cmd, force)
      if (cmd === 'usage') usageSeq.current++
      setCli((prev) =>
        cmd === 'usage' && keepCachedUsage(r, prev.usage) ? prev : { ...prev, [cmd]: r }
      )
    },
    [api]
  )
  const refreshCatalog = useCallback(async (): Promise<RefreshCatalogResult> => {
    const seq = ++refreshSeq.current
    const startCatalogSeq = catalogSeq.current
    setCatalogRefresh({ state: 'refreshing' })
    try {
      const res = await api.refreshRuntimeCatalog()
      if (mounted.current && seq === refreshSeq.current) {
        if (res.catalog && catalogSeq.current === startCatalogSeq) setCatalog(res.catalog)
        setCatalogRefresh({ state: res.ok ? 'idle' : 'error' })
      }
      return res
    } catch (e) {
      const usage: AgyCliResult = {
        ok: false,
        command: 'usage',
        reason: 'failed',
        text: e instanceof Error ? e.message : String(e),
        fetchedAt: Date.now()
      }
      if (mounted.current && seq === refreshSeq.current) setCatalogRefresh({ state: 'error' })
      return { catalog: null, usage, ok: false }
    }
  }, [api])
  const refreshQuota = useCallback(
    async (force = true): Promise<AgyCliResult> => {
      const seq = ++quotaRefreshSeq.current
      const startUsageSeq = usageSeq.current
      setQuotaRefresh({ state: 'refreshing' })
      try {
        const res = await api.refreshAccountQuota(force)
        if (mounted.current && seq === quotaRefreshSeq.current) {
          if (usageSeq.current === startUsageSeq) {
            setCli((prev) => (keepCachedUsage(res, prev.usage) ? prev : { ...prev, usage: res }))
            setQuotaRefresh({ state: res.ok ? 'idle' : 'error' })
          }
        }
        return res
      } catch (e) {
        const res: AgyCliResult = {
          ok: false,
          command: 'usage',
          reason: 'failed',
          text: e instanceof Error ? e.message : String(e),
          fetchedAt: Date.now()
        }
        if (
          mounted.current &&
          seq === quotaRefreshSeq.current &&
          usageSeq.current === startUsageSeq
        ) {
          setQuotaRefresh({ state: 'error' })
        }
        return res
      }
    },
    [api]
  )
  const acknowledgeVersion = useCallback(
    async (version: string) => {
      await api.acknowledgeAgyVersion(version)
      setVersionNotice((prev) => (prev?.version === version ? null : prev))
    },
    [api]
  )
  return {
    settings,
    loaded,
    updateSettings,
    agent,
    catalog,
    catalogRefresh,
    refreshCatalog,
    quotaRefresh,
    refreshQuota,
    upgrade,
    versionNotice,
    acknowledgeVersion,
    cli,
    refreshCli,
    login
  }
}
