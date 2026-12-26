import { ForkProvider } from './components/SessionForks'
import { ScheduleContext } from './components/schedule-context'
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { UxStudyContext } from './ux-study-context'
import { CommandMenu } from './components/CommandMenu'
import type { AppSettings } from '../../shared/app-settings'
import type { AgyApi, CatalogSurface } from '../../shared/ipc-contract'
import { FULL_ACCESS } from '../../shared/full-access'
import { folderName } from '../../shared/paths'
import type { ConfigOption, SessionSummary } from '../../shared/types'
import { Chat } from './components/Chat'
import { DiffPane } from './components/diff/DiffPane'
import { FilePreviewPane } from './components/FilePreviewPane'
import { FilePreviewContext, OpenDiffContext, type FileTarget } from './file-links'
import { Composer } from './components/Composer'
import { PlanBox } from './components/PlanBox'
import { SessionRail } from './components/SessionRail'
import { resolveActivityItemId, useActivitySnapshot } from './components/activity-state'
import { Sidebar } from './components/Sidebar'
import { DevButtons } from './components/DevPanels'
import { ContextRing } from './components/ContextRing'
import { WorkspaceTools } from './components/WorkspaceTools'
import { closeDraft } from './components/editor-drafts'
import { useDevDock } from './components/dev-dock'
import { TitleBar } from './components/TitleBar'
import { Welcome } from './components/Welcome'
import { useSessions } from './store'
import { ChangelogDialog } from './components/ChangelogDialog'
import { Icon } from './components/Icon'
import { useI18n } from './i18n'
import { I18nProvider } from './I18nProvider'
import { useGitChanges, usePr } from './git-store'
import { useHost, type HostState } from './host-store'
import { NARROW_RAIL_MAX, useNarrow } from './use-narrow'
import { Starfield } from './components/Starfield'
import { useLook } from './themes'
import { SettingsPage, type SettingsSection } from './settings/SettingsPage'
import { PluginProvider } from './plugins/PluginProvider'
import { rendererPlugins } from '@plugins/renderer'

const NO_QUEUE: never[] = []

/**
 * The welcome screen shows open sessions' option lists, but a new session never starts in full
 * access: show the ordinary default there instead of another session's dangerous state.
 */
function asNewSessionDefaults(options: ConfigOption[] | undefined): ConfigOption[] | undefined {
  return options?.map((o) =>
    o.id === 'mode' && o.currentValue === FULL_ACCESS ? { ...o, currentValue: 'default' } : o
  )
}

/** Per-viewer layout preference; storage may be unavailable, so never let it throw. */
function usePersistentFlag(key: string, initial: boolean): [boolean, (v: boolean) => void] {
  const [value, setValue] = useState<boolean>(() => {
    try {
      const raw = localStorage.getItem(key)
      return raw === null ? initial : raw === '1'
    } catch {
      return initial
    }
  })
  const set = useCallback(
    (v: boolean): void => {
      setValue(v)
      try {
        localStorage.setItem(key, v ? '1' : '0')
      } catch {
        /* ignore */
      }
    },
    [key]
  )
  return [value, set]
}

export default function App({ api = window.agy }: { api?: AgyApi }): React.JSX.Element {
  const host = useHost(api)
  const { updateSettings } = host
  const onLang = useCallback((lang: 'zh' | 'en') => void updateSettings({ lang }), [updateSettings])
  return (
    <I18nProvider pref={host.settings.lang} onChange={onLang}>
      <Shell api={api} host={host} />
    </I18nProvider>
  )
}

function Shell({ api, host }: { api: AgyApi; host: HostState }): React.JSX.Element {
  const { t, lang } = useI18n()
  const uxStudy = useContext(UxStudyContext)
  const s = useSessions(api, host.agent.info?.canResumeSession)
  const [page, setPage] = useState<'chat' | 'settings'>('chat')
  const [section, setSection] = useState<SettingsSection>('general')
  // The banner's "Log in" asks the account page for the login step, once per click.
  const [loginAsk, setLoginAsk] = useState({ asked: 0, shown: 0 })
  const [reloadingAgy, setReloadingAgy] = useState(false)
  const [changelogModal, setChangelogModal] = useState<{
    version: string
    trigger: HTMLElement | null
  } | null>(null)
  const mainRef = useRef<HTMLElement>(null)
  const inSettings = page === 'settings'
  const { loaded, settings } = host
  const look = useLook(loaded ? settings.appearance.look : undefined)
  const [sidebarOpen, setSidebarOpen] = usePersistentFlag('layout.sidebar', true)
  const [railOpen, setRailOpen] = usePersistentFlag('layout.rail', false)
  // Narrow windows hide the rail whatever was saved; the title-bar button only shows it for now.
  const narrow = useNarrow(NARROW_RAIL_MAX)
  const [narrowRailOpen, setNarrowRailOpen] = useState(false)
  const [narrowSeen, setNarrowSeen] = useState(narrow)
  if (narrowSeen !== narrow) {
    setNarrowSeen(narrow)
    setNarrowRailOpen(false)
  }
  const railShown = narrow ? narrowRailOpen : railOpen
  const toggleRail = useCallback(
    (): void => (narrow ? setNarrowRailOpen((prev) => !prev) : setRailOpen(!railOpen)),
    [narrow, railOpen, setRailOpen]
  )
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    try {
      const w = Number(localStorage.getItem('layout.sidebarWidth'))
      return w >= 200 && w <= 420 ? w : 260
    } catch {
      return 260
    }
  })
  const resizeSidebar = useCallback((w: number): void => {
    setSidebarWidth(w)
    try {
      localStorage.setItem('layout.sidebarWidth', String(w))
    } catch {
      /* ignore */
    }
  }, [])
  // "New session in <folder>": the welcome screen is re-mounted with that folder chosen.
  const [welcome, setWelcome] = useState<{ key: number; folder?: string }>({ key: 0 })
  const [listVersion, setListVersion] = useState(0)
  // The sidebar's session list: the rail reads the active session's worktree annotation from it.
  const [rows, setRows] = useState<SessionSummary[]>([])
  // Mode/model option lists come from the host-managed Runtime Catalog (never stale localStorage).
  const catalogOptions = asNewSessionDefaults(host.catalog?.configOptions) ?? []
  // The newest slash-command list any open session received, kept for the welcome screen.
  const liveCommands = s.liveCommands
  const { updateSettings: saveSettings, settings: hostSettings } = host
  useEffect(() => {
    if (!liveCommands) return
    if (JSON.stringify(liveCommands) === JSON.stringify(hostSettings.lastCommands ?? [])) return
    void saveSettings({ lastCommands: liveCommands })
  }, [liveCommands, hostSettings.lastCommands, saveSettings])
  const view = s.activeId ? s.views[s.activeId] : undefined
  const surface: CatalogSurface = inSettings ? 'settings' : view ? 'session' : 'welcome'
  useEffect(() => {
    void api.setCatalogSurface(surface).catch(() => {})
  }, [api, surface])
  const activeRow = view ? rows.find((r) => r.sessionId === view.sessionId) : undefined
  // The sidebar owns the session list while mounted. A new session can also start with
  // the sidebar closed. Load missing parents and worktree details for branch navigation.
  useEffect(() => {
    if (sidebarOpen || !s.activeId || activeRow) return
    let live = true
    void api
      .listSessions()
      .then((sessions) => {
        if (!live) return
        setRows((known) => {
          const ids = new Set(known.map((r) => r.sessionId))
          return [...known, ...sessions.filter((r) => !ids.has(r.sessionId))]
        })
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [api, sidebarOpen, s.activeId, activeRow])
  const worktreeCleaned =
    !!view && (view.worktreeGone === true || activeRow?.worktree === 'removed')
  const dock = useDevDock(api, view && !inSettings && !worktreeCleaned ? view.sessionId : undefined)
  const { open: openTab, close: closeTab, active: tool } = dock
  const fileTabs = useMemo(
    () => dock.layout.tabs.filter((tab) => tab.kind === 'file' && tab.target),
    [dock.layout.tabs]
  )
  const [keptFileKey, setKeptFileKey] = useState<string | null>(null)
  const keptFileTab =
    tool?.kind === 'file' && tool.target ? tool : fileTabs.find((tab) => tab.key === keptFileKey)
  const [diffMounted, setDiffMounted] = useState<ReadonlySet<string>>(() => new Set())
  const markDiffMounted = useCallback((sid: string) => {
    setDiffMounted((prev) => (prev.has(sid) ? prev : new Set(prev).add(sid)))
  }, [])
  const openPreview = useCallback(
    (target: FileTarget, trigger: HTMLElement) => {
      const key = 'file:' + target.path.toLowerCase()
      setKeptFileKey(key)
      openTab({
        kind: 'file',
        key,
        target,
        trigger,
        title: folderName(target.path)
      })
    },
    [openTab]
  )
  const closePreview = useCallback((): void => {
    if (!tool?.target || !closeDraft(dock.id, tool.target.path, lang === 'zh')) return
    setKeptFileKey((prev) => (prev === tool.key ? null : prev))
    closeTab(tool.key)
    dock.patch({ hidden: true })
    requestAnimationFrame(() => tool.trigger?.focus({ preventScroll: true }))
  }, [tool, dock, closeTab, lang])
  const showFiles = useCallback((): void => {
    dock.patch({ hidden: true })
    if (!railShown) toggleRail()
  }, [dock, railShown, toggleRail])
  const [diff, setDiff] = useState<{ focusPath?: string; seq: number }>({ seq: 0 })
  const { summary, refresh: refreshChanges } = useGitChanges(api, view, {
    paneOpen: tool?.kind === 'diff'
  })
  const pr = usePr(api, view)
  const viewSessionId = view?.sessionId
  const openDiff = useCallback(
    (focusPath?: string): void => {
      if (viewSessionId) markDiffMounted(viewSessionId)
      openTab({ key: 'diff', kind: 'diff' })
      setDiff((d) => ({ focusPath, seq: d.seq + 1 }))
    },
    [viewSessionId, markDiffMounted, openTab]
  )
  const openActivity = useCallback(
    (itemId?: string): void => {
      openTab({ key: 'activity', kind: 'activity', resource: itemId })
    },
    [openTab]
  )
  const activitySnapshot = useActivitySnapshot(api, view?.sessionId ?? '', view?.running)
  const activitySnapshotRef = useRef(activitySnapshot)
  useEffect(() => {
    activitySnapshotRef.current = activitySnapshot
  })
  const onChatOpenActivity = useCallback(
    (tItem: Parameters<typeof resolveActivityItemId>[1]) =>
      openActivity(resolveActivityItemId(activitySnapshotRef.current, tItem)),
    [openActivity]
  )
  const onOpenActivityItem = useCallback(
    (item: { id: string }) => openActivity(item.id),
    [openActivity]
  )
  const runningSubagents = useMemo(
    () =>
      activitySnapshot.running.filter(
        (item) =>
          item.kind === 'subagent' ||
          (item.kind === 'task' && item.source === 'brain' && item.status === 'running')
      ),
    [activitySnapshot.running]
  )
  // "View" on the composer's pending-comments note.
  useEffect(() => {
    const onOpen = (): void => openDiff()
    window.addEventListener('agy:open-diff', onOpen)
    return () => window.removeEventListener('agy:open-diff', onOpen)
  }, [openDiff])
  const closeDiff = useCallback((): void => closeTab('diff'), [closeTab])
  const runningIds = s.runningIds
  const diffKeepAlive =
    !!view &&
    (diffMounted.has(view.sessionId) || dock.layout.tabs.some((tab) => tab.kind === 'diff'))
  const hasKeepAlive = diffKeepAlive || !!keptFileTab

  const { open, activeId, setActive, clearActive, selectSession, restart } = s
  const onRestart = useCallback((): void => void restart(), [restart])
  const onActivateSidebar = useCallback(
    (id: string): void => {
      setPage('chat')
      setActive(id)
    },
    [setActive]
  )
  const onSelectSidebar = useCallback(
    (x: SessionSummary): void => {
      setPage('chat')
      selectSession(x)
    },
    [selectSession]
  )
  const onNewSidebar = useCallback(
    (folder?: string): void => {
      setPage('chat')
      clearActive()
      if (folder) setWelcome((w) => ({ key: w.key + 1, folder }))
    },
    [clearActive]
  )
  const onOpenSettings = useCallback((): void => setPage('settings'), [])
  const onDiffSettings = useCallback(
    (d: AppSettings['diff']): void => void saveSettings({ diff: d }),
    [saveSettings]
  )
  const openPluginSettings = useCallback((): void => {
    setSection('plugins')
    setPage('settings')
  }, [])
  const activeSession = (): { sessionId: string; cwd?: string } | null =>
    view ? { sessionId: view.sessionId, cwd: view.cwd } : null
  const onOpenUsage = (): void => {
    setSection('usage')
    setPage('settings')
  }
  // A clicked system notification (main process) brings its session to front.
  useEffect(
    () =>
      api.onHost((e) => {
        if (e.type !== 'activate') return
        setPage('chat')
        setActive(e.sessionId)
      }),
    [api, setActive]
  )
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && inSettings && !e.defaultPrevented) {
        e.preventDefault()
        setPage('chat')
        return
      }
      if (e.ctrlKey && !e.altKey && !e.metaKey && e.key === ',') {
        e.preventDefault()
        setPage('settings')
        return
      }
      if (!e.ctrlKey || e.altKey || e.metaKey) return
      const k = e.key.toLowerCase()
      if (e.shiftKey && k === 'd') {
        e.preventDefault()
        if (tool?.kind === 'diff') closeDiff()
        else openDiff()
      } else if (!e.shiftKey && k === 'n') {
        e.preventDefault()
        setPage('chat')
        clearActive()
      } else if (!e.shiftKey && k === 'b') {
        e.preventDefault()
        setSidebarOpen(!sidebarOpen)
      } else if (e.key === 'Tab' && open.length > 1) {
        e.preventDefault()
        const i = activeId ? open.indexOf(activeId) : -1
        const next = open[(i + (e.shiftKey ? -1 : 1) + open.length) % open.length]
        setActive(next)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [
    open,
    activeId,
    setActive,
    clearActive,
    sidebarOpen,
    setSidebarOpen,
    inSettings,
    tool,
    openDiff,
    closeDiff
  ])

  return (
    <PluginProvider
      api={api}
      plugins={rendererPlugins}
      activeSession={activeSession}
      openSettings={openPluginSettings}
    >
      <ScheduleContext.Provider value={{ dock, rows, select: s.selectSession }}>
        <ForkProvider
          api={api}
          view={view}
          rows={rows}
          select={s.selectSession}
          onOpen={s.openSession}
          canForkNative={host.agent.info?.canForkSession === true}
          inRepo={summary?.repo.kind === 'repo'}
          onCreated={(row) =>
            setRows((prev) => {
              const next = prev.some((r) => r.sessionId === row.sessionId) ? prev : [row, ...prev]
              if (!view || next.some((r) => r.sessionId === view.sessionId)) return next
              const { sessionId, title, cwd, fork, source } = view
              return [...next, { sessionId, title, cwd, fork, source }]
            })
          }
        >
          <div
            className={`app${sidebarOpen ? '' : ' no-sidebar'}`}
            style={{ '--sidebar-w': `${sidebarWidth}px` } as React.CSSProperties}
          >
            {look === 'sky' && <Starfield />}
            <TitleBar
              dev={
                <>
                  {uxStudy && (
                    <CommandMenu
                      actions={[
                        {
                          id: 'general',
                          label: t('settings') + ' · ' + t('secGeneral'),
                          terms: 'settings general theme 设置 主题',
                          run: () => {
                            setSection('general')
                            setPage('settings')
                          }
                        },
                        {
                          id: 'usage',
                          label: t('settings') + ' · ' + t('secUsage'),
                          terms: 'usage quota 用量 配额',
                          run: onOpenUsage
                        },
                        {
                          id: 'extensions',
                          label: t('settings') + ' · ' + t('secExtensions'),
                          terms: 'extensions plugins skills mcp 扩展 插件 技能',
                          run: () => {
                            setSection('skills')
                            setPage('settings')
                          }
                        },
                        ...(inSettings
                          ? [
                              {
                                id: 'back',
                                label: t('back'),
                                terms: 'chat home 返回 会话 首页',
                                run: () => setPage('chat')
                              }
                            ]
                          : []),
                        ...(dock.id
                          ? [
                              {
                                id: 'terminal',
                                label: lang === 'zh' ? '打开终端' : 'Open terminal',
                                terms: 'terminal powershell 终端',
                                run: () => dock.show('terminal')
                              },
                              {
                                id: 'diff',
                                label: lang === 'zh' ? '查看文件差异' : 'View file changes',
                                terms: 'diff changes 文件 改动 差异',
                                run: () => openDiff()
                              },
                              {
                                id: 'activity',
                                label: lang === 'zh' ? '查看活动' : 'View activity',
                                terms: 'activity tasks subagents 活动 任务 子代理',
                                run: () => openActivity()
                              }
                            ]
                          : [])
                      ]}
                    />
                  )}
                  {dock.id ? (
                    <DevButtons dock={dock} runningCount={activitySnapshot.running.length} />
                  ) : null}
                </>
              }
              title={
                inSettings
                  ? t('settings')
                  : view
                    ? activeRow?.title || view.title || t('newSession')
                    : undefined
              }
              project={!inSettings && view?.cwd ? folderName(view.cwd) : undefined}
              sidebarOpen={sidebarOpen}
              onToggleSidebar={() => setSidebarOpen(!sidebarOpen)}
              context={
                !inSettings && view ? (
                  <ContextRing
                    usage={view.usage}
                    items={view.items}
                    sessionId={view.sessionId}
                    api={api}
                  />
                ) : undefined
              }
              railOpen={railShown && !tool}
              onToggleRail={view && !inSettings ? (tool ? showFiles : toggleRail) : undefined}
              running={!inSettings && view?.running}
            />
            <div className="workspace">
              <Sidebar
                hidden={!sidebarOpen}
                apps={dock.apps}
                onApp={dock.openApp}
                api={api}
                activeId={s.activeId}
                openIds={s.open}
                canLoadSession={host.agent.info?.canLoadSession}
                sessionStatuses={s.sessionStatuses}
                onOpen={s.openSession}
                onList={setRows}
                onActivate={onActivateSidebar}
                onSelect={onSelectSidebar}
                onNew={onNewSidebar}
                width={sidebarWidth}
                onResize={resizeSidebar}
                onSettings={onOpenSettings}
                settingsOpen={inSettings}
                // also re-read when any turn starts/ends: agy lists a session only after its first message
                // and after a login: what agy said while logged out was an auth error
                refreshKey={`${listVersion}:${runningIds}:${host.agent.loggedOut}:${host.login}`}
              />
              <main className="main" ref={mainRef} tabIndex={-1}>
                {(host.agent.loggedOut || host.upgrade || host.versionNotice) && (
                  <div className="banner-stack">
                    {host.agent.loggedOut && (
                      <div className="banner" role="alert" aria-label={t('loggedOutTitle')}>
                        <span>{t('loggedOutBody')}</span>
                        <button
                          type="button"
                          className="btn primary"
                          onClick={() => {
                            setSection('account')
                            setPage('settings')
                            setLoginAsk((a) => ({ ...a, asked: a.asked + 1 }))
                          }}
                        >
                          {t('logIn')}
                        </button>
                      </div>
                    )}
                    {host.upgrade && (
                      <div className="banner banner-upgrade" role="status" aria-live="polite">
                        <div className="banner-main">
                          <Icon name="refresh" size={16} className="banner-icon" />
                          <div className="banner-text">
                            <span className="banner-title">
                              {t('upgradeTitle', { version: host.upgrade.availableVersion })}
                            </span>
                            <span className="banner-sub">
                              {t('upgradeBody', { current: host.upgrade.currentVersion })}
                            </span>
                          </div>
                        </div>
                        <div className="banner-actions">
                          <button
                            type="button"
                            className="btn primary sm"
                            disabled={reloadingAgy}
                            onClick={() => {
                              setReloadingAgy(true)
                              void api.restartAgent().finally(() => setReloadingAgy(false))
                            }}
                          >
                            <Icon
                              name="refresh"
                              size={13}
                              className={reloadingAgy ? 'spinning' : undefined}
                            />
                            <span>{reloadingAgy ? t('reloading') : t('reloadNow')}</span>
                          </button>
                        </div>
                      </div>
                    )}
                    {host.versionNotice && (
                      <div className="banner banner-notice" role="status">
                        <div className="banner-main">
                          <Icon name="sparkle" size={15} className="banner-icon" />
                          <div className="banner-text">
                            <span className="banner-title">
                              {t('versionNoticeTitle', { version: host.versionNotice.version })}
                            </span>
                            <span className="banner-sub">{t('versionNoticeSub')}</span>
                          </div>
                        </div>
                        <div className="banner-actions">
                          <button
                            type="button"
                            className="btn sm"
                            onClick={(e) => {
                              const version = host.versionNotice!.version
                              setChangelogModal({ version, trigger: e.currentTarget })
                              void host.acknowledgeVersion?.(version)
                            }}
                          >
                            {t('viewChangelog')}
                          </button>
                          <button
                            type="button"
                            className="banner-dismiss"
                            aria-label={t('dismissVersionNotice')}
                            title={t('dismissVersionNotice')}
                            onClick={() => {
                              void host.acknowledgeVersion?.(host.versionNotice!.version)
                            }}
                          >
                            <Icon name="x" size={14} />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
                {inSettings ? (
                  <SettingsPage
                    commands={view?.commands.map((c) => c.name)}
                    sessionId={s.activeId ?? undefined}
                    api={api}
                    host={host}
                    section={section}
                    onSection={setSection}
                    onClose={() => setPage('chat')}
                    configOptions={catalogOptions}
                    loginRequest={loginAsk.asked}
                    startLogin={loginAsk.asked > loginAsk.shown}
                    onLoginShown={() =>
                      setLoginAsk((a) => (a.shown === a.asked ? a : { ...a, shown: a.asked }))
                    }
                  />
                ) : view ? (
                  <>
                    <FilePreviewContext.Provider value={openPreview}>
                      <OpenDiffContext.Provider value={openDiff}>
                        <Chat
                          view={view}
                          api={api}
                          onRestart={onRestart}
                          restarting={s.restarting}
                          worktreeCleaned={worktreeCleaned}
                          runningSubagents={runningSubagents}
                          onOpenActivity={onChatOpenActivity}
                          onOpenActivityItem={onOpenActivityItem}
                        />
                      </OpenDiffContext.Provider>
                    </FilePreviewContext.Provider>
                    <div className="dock">
                      <div className="column">
                        <PlanBox view={view} sessionId={view.sessionId} api={api} />
                        <Composer
                          key={view.sessionId}
                          view={view}
                          sessionId={view.sessionId}
                          api={api}
                          queue={s.queues[view.sessionId] ?? NO_QUEUE}
                          blockedReason={host.agent.loggedOut ? t('loggedOutBody') : undefined}
                          worktreeCleaned={worktreeCleaned}
                          usage={host.cli.usage}
                          quotaRefreshState={host.quotaRefresh.state}
                          onRefreshQuota={(force) => void host.refreshQuota(force)}
                          onOpenUsage={onOpenUsage}
                          canLoadSession={host.agent.info?.canLoadSession}
                          imagesAllowed={host.agent.info?.promptCapabilities.image ?? true}
                          audioAllowed={host.agent.info?.promptCapabilities.audio ?? false}
                          pet={{
                            enabled: host.settings.appearance.pet,
                            coat: host.settings.appearance.petCoat
                          }}
                        />
                      </div>
                    </div>
                  </>
                ) : (
                  <Welcome
                    key={welcome.key}
                    initialFolder={welcome.folder}
                    configOptions={catalogOptions}
                    defaults={host.settings.newSession}
                    worktreePrefs={host.settings.git.worktreeByRepo}
                    usage={host.cli.usage}
                    onOpenUsage={onOpenUsage}
                    quotaRefreshState={host.quotaRefresh.state}
                    onRefreshQuota={() => void host.refreshQuota(true)}
                    commands={host.catalog?.commands ?? host.settings.lastCommands}
                    imagesAllowed={host.agent.info?.promptCapabilities.image ?? true}
                    audioAllowed={host.agent.info?.promptCapabilities.audio ?? false}
                    pet={{
                      enabled: host.settings.appearance.pet,
                      coat: host.settings.appearance.petCoat
                    }}
                    onDefaultsChange={(newSession) => void host.updateSettings({ newSession })}
                    api={api}
                    onCreated={(init, cwd) => {
                      s.openSession(init, cwd)
                      setListVersion((n) => n + 1)
                    }}
                  />
                )}
              </main>
              <FilePreviewContext.Provider value={openPreview}>
                {view && (tool || hasKeepAlive) && (
                  <WorkspaceTools
                    key={view.sessionId}
                    hidden={inSettings || !tool}
                    dock={dock}
                    view={view}
                    catalogOptions={catalogOptions}
                    onDiff={openDiff}
                    onActivate={s.setActive}
                  >
                    {diffKeepAlive && (
                      <DiffPane
                        key={view.sessionId}
                        hidden={inSettings || tool?.kind !== 'diff'}
                        api={api}
                        view={view}
                        summary={summary}
                        focusPath={diff.focusPath}
                        focusSeq={diff.seq}
                        onClose={closeDiff}
                        onCompareChanged={refreshChanges}
                        settings={host.settings.diff}
                        onSettings={onDiffSettings}
                        pr={pr}
                        branchPrefix={host.settings.git.branchPrefix}
                      />
                    )}
                    {keptFileTab?.target && (
                      <FilePreviewPane
                        key={keptFileTab.key}
                        hidden={inSettings || tool?.key !== keptFileTab.key}
                        api={api}
                        sessionId={dock.id}
                        target={keptFileTab.target}
                        narrow={narrow}
                        onClose={closePreview}
                        onFiles={showFiles}
                      />
                    )}
                  </WorkspaceTools>
                )}
                {view && railShown && !tool && !inSettings && (
                  <SessionRail
                    view={view}
                    api={api}
                    summary={summary}
                    onOpenDiff={openDiff}
                    onOpenActivity={openActivity}
                    activitySnapshot={activitySnapshot}
                    pr={pr.state?.pr ?? null}
                    row={activeRow}
                  />
                )}
              </FilePreviewContext.Provider>
            </div>
            {changelogModal && (
              <ChangelogDialog
                api={api}
                version={changelogModal.version}
                trigger={changelogModal.trigger}
                fallbackFocus={() =>
                  document.querySelector<HTMLElement>(
                    'nav.sidebar:not([hidden]) .sidebar-settings'
                  ) ?? mainRef.current
                }
                onClose={() => setChangelogModal(null)}
              />
            )}
          </div>
        </ForkProvider>
      </ScheduleContext.Provider>
    </PluginProvider>
  )
}
