import { ScheduleEntry } from './ScheduleActions'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { McpAppEntry } from '../../../shared/extensions'
import type { ConversationLabels } from '../../../shared/types'
import { ContextMenu } from './SelectionMenu'
import type { AgyApi } from '../../../shared/ipc-contract'
import { folderName, normalizeCwd } from '../../../shared/paths'
import type { SessionInit, SessionSummary, SessionView } from '../../../shared/types'
import { DRAFT_CHANGE_EVENT, hasDraft } from '../drafts'
import { sessionStatusOf, type SessionStatus } from '../store'
import { relativeTime } from '../time'
import { ConfirmDialog } from './ConfirmDialog'
import { Icon } from './Icon'
import { useI18n, type Translate } from '../i18n'

const SIDEBAR_MIN = 200
const SIDEBAR_MAX = 420
const SIDEBAR_DEFAULT = 260
const clampWidth = (w: number): number =>
  Math.round(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, w)))

interface Section {
  key: string
  title: string
  /** Project folder (for "New session in …"); absent for loose conversations. */
  path?: string
  tooltip?: string
  list: SessionSummary[]
}

/** agy spells one folder several ways (E:/x, /E:/x, /E%3A/x): group on the normalized path. */
function buildSections(
  sessions: SessionSummary[],
  t: Translate,
  pinOrder: Map<string, number>
): Section[] {
  const groups = new Map<string, { path: string; list: SessionSummary[] }>()
  const pinned: SessionSummary[] = []
  const loose: SessionSummary[] = []
  const named = new Map<string, SessionSummary[]>()
  for (const raw of sessions) {
    // A worktree session sits with the folder it was made from.
    const home = raw.originFolder ?? raw.cwd
    const s = home ? { ...raw, cwd: normalizeCwd(home) } : raw
    if (pinOrder.has(s.sessionId)) {
      pinned.push(s)
      continue
    }
    const name = s.labels?.conversationGroupId
    if (name) {
      const rows = named.get(name) ?? []
      rows.push(s)
      named.set(name, rows)
      continue
    }
    // Desktop conversations outside any project go last, under "Conversations".
    if (s.inProject === false) {
      loose.push(s)
      continue
    }
    const path = s.cwd ?? ''
    const key = path.toLowerCase()
    const g = groups.get(key) ?? { path, list: [] }
    g.list.push(s)
    groups.set(key, g)
  }
  const sections: Section[] = [...groups].map(([key, { path, list }]) => ({
    key,
    title: path ? folderName(path) : t('noFolder'),
    path: path || undefined,
    tooltip: path || undefined,
    list
  }))
  sections.unshift(...[...named].map(([title, list]) => ({ key: ':group:' + title, title, list })))
  if (pinned.length) {
    pinned.sort((a, b) => pinOrder.get(a.sessionId)! - pinOrder.get(b.sessionId)!)
    sections.unshift({ key: ':pinned', title: t('pinnedSessions'), list: pinned })
  }
  if (loose.length) sections.push({ key: ':conversations', title: t('conversations'), list: loose })
  return sections
}

const PREFERENCES = 'sidebar.sessionPreferences'
const SIDEBAR_VIEW_KEY = 'sidebar.view'
type SidebarViewMode = 'project' | 'recent'

function readViewMode(): SidebarViewMode {
  try {
    return localStorage.getItem(SIDEBAR_VIEW_KEY) === 'recent' ? 'recent' : 'project'
  } catch {
    return 'project'
  }
}

function writeViewMode(mode: SidebarViewMode): void {
  try {
    localStorage.setItem(SIDEBAR_VIEW_KEY, mode)
  } catch {
    /* storage unavailable */
  }
}

function sortByRecent(sessions: SessionSummary[]): SessionSummary[] {
  return sessions
    .map((s, idx) => ({ s, idx, ts: s.updatedAt ? Date.parse(s.updatedAt) || 0 : 0 }))
    .sort((a, b) => b.ts - a.ts || a.idx - b.idx)
    .map((entry) => entry.s)
}

function sessionSubtitle(s: SessionSummary): { name: string; path: string } | null {
  const raw = s.originFolder ?? s.cwd
  if (!raw) return null
  const path = normalizeCwd(raw)
  return { name: folderName(path), path }
}

interface Preferences {
  titles: Record<string, string>
  pinned: string[]
}

// Display names and pin order belong to this app. Never rewrite agy's saved conversations.
function readPreferences(): Preferences {
  try {
    const saved = JSON.parse(localStorage.getItem(PREFERENCES) ?? '{}')
    const titles = Object.fromEntries(
      Object.entries(saved.titles ?? {}).filter(([, name]) => typeof name === 'string')
    )
    const pinned = Array.isArray(saved.pinned)
      ? saved.pinned.filter((id: unknown) => typeof id === 'string')
      : []
    return { titles: titles as Record<string, string>, pinned }
  } catch {
    return { titles: {}, pinned: [] }
  }
}

/** Branch of a worktree session, or the note that its worktree was removed. */
function WorktreeLabel({ s }: { s: SessionSummary }): React.JSX.Element | null {
  const { t } = useI18n()
  if (s.worktree === 'removed') return <span className="item-cleaned">{t('worktreeCleaned')}</span>
  if (!s.branch) return null
  return (
    <span className="item-branch" title={s.branch}>
      <Icon name="branch" size={11} />
      {s.branch}
    </span>
  )
}

export const Sidebar = memo(function Sidebar({
  api,
  apps,
  onApp,
  activeId,
  openIds = [],
  canLoadSession = true,
  onOpen,
  onList,
  onActivate,
  onSelect,
  onNew,
  views,
  sessionStatuses,
  loadedIds = [],
  onCloseSession,
  refreshKey = '',
  width,
  onResize,
  onSettings,
  settingsOpen = false,
  hidden = false
}: {
  api: AgyApi
  apps?: McpAppEntry[]
  onApp?: (entry: McpAppEntry) => void
  activeId: string | null
  /** Sessions already open in this window: clicking them only switches to them. */
  openIds?: string[]
  canLoadSession?: boolean
  onOpen: (init: SessionInit, cwd: string) => void
  /** Receives every list this sidebar loads (the right rail reads worktree info from it). */
  onList?: (list: SessionSummary[]) => void
  onActivate?: (id: string) => void
  /** When given, the parent owns opening/loading (instant open + loading state). */
  onSelect?: (s: SessionSummary) => void
  /** When given, "New session" hands off to the parent (welcome composer), with the folder
   *  when it came from a folder's own button. */
  onNew?: (folder?: string) => void
  /** Live views of open sessions (optional fallback when sessionStatuses is omitted). */
  views?: Record<string, SessionView>
  /** Referentially stable status map so background text chunks never re-render the sidebar. */
  sessionStatuses?: Record<string, SessionStatus>
  /** Session IDs currently loaded in agy Core memory. */
  loadedIds?: string[]
  /** Releases an idle loaded session worker without deleting or archiving it. */
  onCloseSession?: (sessionId: string) => Promise<void>
  /** Bump to re-read the session list (e.g. after a session was created). */
  refreshKey?: number | string
  /** Current width in px; with onResize the right edge becomes a drag/keyboard separator. */
  width?: number
  onResize?: (width: number) => void
  /** Opens the settings page (footer gear button). */
  onSettings?: () => void
  settingsOpen?: boolean
  hidden?: boolean
}): React.JSX.Element {
  const { t, lang } = useI18n()
  const [rawSessions, setSessions] = useState<SessionSummary[]>([])
  const [prefs, setPrefs] = useState(readPreferences)
  const [organizing, organize] = useState<{
    s: SessionSummary
    x: number
    y: number
    opener: HTMLElement | null
  } | null>(null)
  const globalApps = apps?.filter((e) => e.surface === 'global')
  const zh = lang === 'zh'
  const [editing, setEditing] = useState<string | null>(null)
  const sessions = useMemo(
    () =>
      rawSessions.map((s) =>
        Object.hasOwn(prefs.titles, s.sessionId) ? { ...s, title: prefs.titles[s.sessionId] } : s
      ),
    [rawSessions, prefs.titles]
  )
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
  const [viewMode, setViewMode] = useState<SidebarViewMode>(readViewMode)
  const [draftIds, setDraftIds] = useState<ReadonlySet<string>>(() => new Set())
  const [now, setNow] = useState(() => Date.now())
  const [query, setQuery] = useState('')
  const [archivedOpen, setArchivedOpen] = useState(false)
  const [dirty, setDirty] = useState<{
    s: SessionSummary
    files: number
    /** What the dialog showed: "Archive anyway" confirms exactly this state. */
    fingerprint: string | null
    opener: HTMLElement | null
  } | null>(null)
  const [menu, setMenu] = useState<{
    s: SessionSummary
    x: number
    y: number
    opener: HTMLElement | null
  } | null>(null)
  const drag = useRef<{ x: number; width: number } | null>(null)

  // Only the newest listSessions response may land.
  const listSeq = useRef(0)
  const refresh = useCallback(async () => {
    const seq = ++listSeq.current
    try {
      const list = await api.listSessions()
      if (seq !== listSeq.current) return
      setSessions(list)
      setNow(Date.now())
      setError(null)
    } catch (e) {
      if (seq !== listSeq.current) return
      setError(e instanceof Error ? e.message : String(e))
    }
    // Every accepted response ends the initial "Loading…", even if it overtook the first one.
    setLoaded(true)
  }, [api])

  // Subscribe-style effect with a cancel flag (state is only set after the await).
  useEffect(() => {
    let live = true
    const seq = ++listSeq.current
    api.listSessions().then(
      (list) => {
        if (!live || seq !== listSeq.current) return
        setSessions(list)
        setNow(Date.now())
        setError(null)
        setLoaded(true)
      },
      (e: unknown) => {
        if (!live || seq !== listSeq.current) return
        setError(e instanceof Error ? e.message : String(e))
        setLoaded(true)
      }
    )
    return () => {
      live = false
    }
  }, [api, refreshKey])

  useEffect(() => {
    onList?.(sessions)
  }, [onList, sessions])

  // Archive changes (from any window) re-read the list.
  useEffect(
    () =>
      api.onHost((e) => {
        if (e.type === 'sessions' || e.type === 'work-open' || e.type === 'work-change')
          void refresh()
        if (e.type === 'work-title') {
          const prev = readPreferences()
          const next = { ...prev, titles: { ...prev.titles, [e.sessionId]: e.title } }
          try {
            localStorage.setItem(PREFERENCES, JSON.stringify(next))
            setPrefs(next)
          } catch {
            setError(t('sessionSaveFailed'))
          }
        }
      }),
    [api, refresh, t]
  )

  const savePrefs = (next: Preferences): void => {
    try {
      localStorage.setItem(PREFERENCES, JSON.stringify(next))
      setPrefs(next)
    } catch {
      setError(t('sessionSaveFailed'))
    }
  }
  const changeLabels = async (id: string, patch: ConversationLabels): Promise<boolean> => {
    try {
      const labels = await api.changeConversation(id, patch)
      setSessions((old) => old.map((s) => (s.sessionId === id ? { ...s, labels } : s)))
      return true
    } catch {
      setError(t('sessionSaveFailed'))
      return false
    }
  }
  const togglePin = (id: string): void => {
    const pinned = pinOrder.has(id)
    void changeLabels(id, { pinned: !pinned })
    savePrefs({
      ...prefs,
      pinned: pinned ? prefs.pinned.filter((p) => p !== id) : [id, ...prefs.pinned]
    })
    if (!pinned) {
      if (collapsed.has(':pinned')) toggle(':pinned')
      if (list.current) list.current.scrollTop = 0
    }
  }
  useEffect(() => {
    const syncDrafts = (): void => {
      const next = new Set<string>()
      for (const s of sessions) {
        if (hasDraft(s.sessionId)) next.add(s.sessionId)
      }
      setDraftIds(next)
    }
    syncDrafts()
    window.addEventListener(DRAFT_CHANGE_EVENT, syncDrafts)
    window.addEventListener('storage', syncDrafts)
    return () => {
      window.removeEventListener(DRAFT_CHANGE_EVENT, syncDrafts)
      window.removeEventListener('storage', syncDrafts)
    }
  }, [sessions])

  const loadedSet = useMemo(() => new Set(loadedIds), [loadedIds])

  const toggleViewMode = (): void => {
    const next: SidebarViewMode = viewMode === 'project' ? 'recent' : 'project'
    setViewMode(next)
    writeViewMode(next)
  }

  const list = useRef<HTMLDivElement>(null)
  const savedScrollTop = useRef(0)
  useLayoutEffect(() => {
    if (!hidden && list.current) list.current.scrollTop = savedScrollTop.current
  }, [hidden])
  const statusOf = (id: string): SessionStatus | undefined => {
    if (sessionStatuses) return sessionStatuses[id]
    return sessionStatusOf(views?.[id])
  }
  const canClose = (id: string): boolean => {
    const status = statusOf(id)
    return status !== 'running' && status !== 'needs-attention' && views?.[id]?.running !== true
  }
  const closeWorker = async (s: SessionSummary, opener?: HTMLElement | null): Promise<void> => {
    if (!onCloseSession || !canClose(s.sessionId)) return
    setMenu(null)
    try {
      await onCloseSession(s.sessionId)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      opener?.focus()
    }
  }

  // The list is re-read by the `sessions` broadcast, not here.
  const archive = async (
    s: SessionSummary,
    opener: HTMLElement | null,
    force?: { fingerprint: string | null }
  ): Promise<void> => {
    setMenu(null)
    try {
      const r = force
        ? await api.archiveSession(s.sessionId, { force: true, fingerprint: force.fingerprint })
        : await api.archiveSession(s.sessionId)
      if (!r.ok) {
        if (r.reason === 'dirty') {
          setDirty({ s, files: r.files, fingerprint: r.fingerprint, opener })
        } else {
          if (r.reason === 'running') setError(t('archiveRunning'))
          opener?.focus()
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      opener?.focus()
    }
  }

  const unarchive = async (s: SessionSummary): Promise<void> => {
    try {
      await api.unarchiveSession(s.sessionId)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  // Fallback when no parent flow is given: pick a folder (unless given) and create at once.
  const createNew = useCallback(
    async (folder?: string) => {
      if (onNew) {
        onNew(folder)
        return
      }
      if (busy) return
      setBusy(true)
      try {
        const cwd = folder ?? (await api.pickFolder())
        if (!cwd) return
        const init = await api.newSession(cwd)
        onOpen(init, cwd)
        void refresh()
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      } finally {
        setBusy(false)
      }
    },
    [api, busy, onNew, onOpen, refresh]
  )

  const unavailable = (s: SessionSummary): boolean =>
    !canLoadSession && !openIds.includes(s.sessionId)
  const open = async (s: SessionSummary): Promise<void> => {
    // Re-loading an open session would replay its history over the live view (and the
    // main process refuses it mid-turn), so an open session is just brought to front.
    if (openIds.includes(s.sessionId)) {
      onActivate?.(s.sessionId)
      return
    }
    if (!canLoadSession) {
      setError(t('MCP_NO_LOAD'))
      return
    }
    if (onSelect) {
      onSelect(s)
      return
    }
    const cwd = s.cwd ?? ''
    try {
      const init = await api.loadSession(s.sessionId, cwd)
      onOpen(init, cwd)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const toggle = (key: string): void =>
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  const needle = query.trim().toLowerCase()
  const matching = needle
    ? sessions.filter((s) =>
        [
          s.title || s.sessionId,
          s.cwd,
          s.cwd ? normalizeCwd(s.cwd) : '',
          s.originFolder,
          s.originFolder ? normalizeCwd(s.originFolder) : '',
          s.branch,
          s.sourceBranch,
          s.labels?.conversationGroupId,
          ...(s.labels?.tags ?? []),
          s.labels?.starred ? (zh ? '收藏' : 'starred') : '',
          draftIds.has(s.sessionId) ? 'draft 草稿' : ''
        ].some((v) => v?.toLowerCase().includes(needle))
      )
    : sessions
  const shown = matching.filter((s) => s.archivedAt === undefined)
  const archivedList = matching
    .filter((s) => s.archivedAt !== undefined)
    .sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0))
  const pinOrder = new Map(prefs.pinned.map((id, i) => [id, i]))
  for (const s of shown) {
    if (s.labels?.pinned === false) pinOrder.delete(s.sessionId)
    else if (s.labels?.pinned && !pinOrder.has(s.sessionId))
      pinOrder.set(s.sessionId, prefs.pinned.length + pinOrder.size)
  }
  const sections = buildSections(shown, t, pinOrder)
  const recentRows = viewMode === 'recent' ? sortByRecent(shown) : []

  const renderStatusDot = (
    s: SessionSummary,
    status: SessionStatus | null,
    isLoaded: boolean,
    sectionKey?: string
  ): React.JSX.Element => {
    if (status === 'running')
      return <span className="item-status running" role="img" aria-label={t('running')} />
    if (status === 'loading')
      return <span className="item-status running" role="img" aria-label={t('loading')} />
    if (status === 'needs-attention')
      return (
        <span className="item-status attention" role="img" aria-label={t('statusNeedsAttention')} />
      )
    if (status === 'unread-done')
      return <span className="item-status unread" role="img" aria-label={t('statusUnreadDone')} />
    if (status === 'exited')
      return <span className="item-status exited" role="img" aria-label={t('statusExited')} />
    if (isLoaded)
      return <span className="item-status idle-loaded" role="img" aria-label={t('statusLoaded')} />
    if (sectionKey === ':pinned') return <Icon name="pin" size={13} className="item-pin" />
    if (s.fork) return <Icon name="branch" size={13} className="item-pin fork-status" />
    return <span className="item-status" aria-hidden="true" />
  }

  const renderSessionRow = (
    s: SessionSummary,
    { showSubtitle, sectionKey }: { showSubtitle: boolean; sectionKey?: string }
  ): React.JSX.Element => {
    const status = statusOf(s.sessionId) ?? null
    const isLoaded = loadedSet.has(s.sessionId)
    const showDraft = draftIds.has(s.sessionId)
    const subtitle = showSubtitle ? sessionSubtitle(s) : null
    const name = s.title || s.sessionId.slice(0, 8)
    if (editing === s.sessionId) {
      return (
        <input
          key={s.sessionId}
          className="session-rename"
          aria-label={t('sessionName')}
          autoFocus
          defaultValue={s.title ?? ''}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={(e) => {
            const title = e.currentTarget.value.trim()
            if (title && title !== s.title)
              savePrefs({
                ...prefs,
                titles: { ...prefs.titles, [s.sessionId]: title }
              })
            setEditing(null)
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key !== 'Escape' && e.key !== 'Enter') return
            e.preventDefault()
            e.stopPropagation()
            if (e.key === 'Escape') e.currentTarget.value = s.title ?? ''
            e.currentTarget.blur()
          }}
        />
      )
    }
    const closable = canClose(s.sessionId)
    return (
      <div
        key={s.sessionId}
        className={`sidebar-row${isLoaded ? ' loaded' : ''}`}
        onContextMenu={(e) => {
          e.preventDefault()
          setMenu({
            s,
            x: e.clientX,
            y: e.clientY,
            opener: e.currentTarget.querySelector<HTMLElement>('.sidebar-item')
          })
        }}
      >
        <button
          type="button"
          className={`sidebar-item${s.sessionId === activeId ? ' active' : ''}${subtitle ? ' has-subtitle' : ''}`}
          aria-current={s.sessionId === activeId ? 'true' : undefined}
          onClick={() => void open(s)}
          aria-disabled={unavailable(s) || undefined}
          title={unavailable(s) ? t('MCP_NO_LOAD') : s.title}
        >
          {renderStatusDot(s, status, isLoaded, sectionKey)}
          {s.labels?.starred && <Icon name="star" size={13} className="item-star" />}
          <span className="item-main">
            <span className="item-title" title={s.labels?.tags?.join(' · ') || undefined}>
              {name}
            </span>
            {subtitle && (
              <span className="item-subtitle" title={subtitle.path}>
                {subtitle.name}
              </span>
            )}
          </span>
          {showDraft ? (
            <span className="sb-draft-word">{t('draft')}</span>
          ) : (
            <WorktreeLabel s={s} />
          )}
          {s.updatedAt && <span className="item-time">{relativeTime(s.updatedAt, now, lang)}</span>}
        </button>
        <div className="item-row-actions">
          {isLoaded && onCloseSession && (
            <button
              type="button"
              className="icon-button item-unload"
              aria-label={t('closeSessionItem', { name })}
              title={closable ? t('closeSessionTip') : t('closeRunning')}
              disabled={!closable}
              onClick={(e) => {
                e.stopPropagation()
                void closeWorker(s, e.currentTarget)
              }}
            >
              <Icon name="x" size={13} />
            </button>
          )}
          <button
            type="button"
            className="icon-button item-more"
            aria-haspopup="menu"
            aria-expanded={
              menu?.opener?.classList.contains('item-more') === true &&
              menu.s.sessionId === s.sessionId
            }
            aria-label={t('sessionActions')}
            onClick={(e) => {
              if (menu?.opener === e.currentTarget) {
                setMenu(null)
                return
              }
              const r = e.currentTarget.getBoundingClientRect()
              setMenu({ s, x: r.left, y: r.bottom + 4, opener: e.currentTarget })
            }}
          >
            <Icon name="more" size={14} />
          </button>
        </div>
      </div>
    )
  }

  const resizeTo = (w: number): void => onResize?.(clampWidth(w))
  const onSeparatorKey = (e: React.KeyboardEvent): void => {
    if (width === undefined) return
    const step = e.shiftKey ? 48 : 16
    if (e.key === 'ArrowRight') resizeTo(width + step)
    else if (e.key === 'ArrowLeft') resizeTo(width - step)
    else if (e.key === 'Home') resizeTo(SIDEBAR_MIN)
    else if (e.key === 'End') resizeTo(SIDEBAR_MAX)
    else return
    e.preventDefault()
  }
  const endDrag = (e: React.PointerEvent<HTMLDivElement>): void => {
    drag.current = null
    e.currentTarget.releasePointerCapture?.(e.pointerId)
    document.body.classList.remove('resizing')
  }

  return (
    <nav className="sidebar" hidden={hidden} aria-label={t('sessions')}>
      <div className="sidebar-head">
        <button
          type="button"
          className="sidebar-new"
          onClick={() => void createNew()}
          disabled={busy}
          aria-label={t('newSession')}
          title={t('newSessionTip')}
        >
          <Icon name="plus" />
          <span>{t('newSession')}</span>
          <span className="kbd" aria-hidden="true">
            Ctrl+N
          </span>
        </button>
        <div className="sb-search-row">
          <label className="sidebar-search">
            <Icon name="search" size={14} />
            <input
              type="search"
              aria-label={t('filterSessions')}
              placeholder={t('filterSessions')}
              spellCheck={false}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && query) {
                  e.preventDefault()
                  e.stopPropagation()
                  setQuery('')
                }
              }}
            />
          </label>
          <button
            type="button"
            className={`icon-button sb-view-toggle${viewMode === 'recent' ? ' on' : ''}`}
            aria-label={
              viewMode === 'project'
                ? t('sidebarViewSwitchToRecent')
                : t('sidebarViewSwitchToProject')
            }
            aria-pressed={viewMode === 'recent'}
            title={viewMode === 'project' ? t('sidebarViewProject') : t('sidebarViewRecent')}
            onClick={toggleViewMode}
          >
            <Icon name={viewMode === 'project' ? 'folder' : 'clock'} size={14} />
          </button>
        </div>
      </div>
      {error && (
        <div className="sidebar-error" role="alert" title={error}>
          {error}
        </div>
      )}
      {dirty && (
        <ConfirmDialog
          title={t('archiveDirtyTitle')}
          message={
            dirty.files < 0
              ? t('archiveDirtyUnreadable')
              : dirty.files === 1
                ? t('archiveDirtyOne')
                : t('archiveDirtyMany', { n: dirty.files })
          }
          confirmLabel={t('archiveAnyway')}
          cancelLabel={t('cancel')}
          onCancel={() => {
            dirty.opener?.focus()
            setDirty(null)
          }}
          onConfirm={() => {
            const d = dirty
            setDirty(null)
            void archive(d.s, d.opener, { fingerprint: d.fingerprint })
          }}
        />
      )}
      <div
        className="sidebar-list"
        ref={list}
        onScroll={(e) => {
          savedScrollTop.current = e.currentTarget.scrollTop
        }}
      >
        {!loaded && <div className="sidebar-loading">{t('loadingSessions')}</div>}
        {loaded && needle && shown.length === 0 && archivedList.length === 0 && (
          <div className="sidebar-loading">{t('noMatch', { query: query.trim() })}</div>
        )}
        {viewMode === 'recent' ? (
          <div className="sidebar-group">
            {recentRows.map((s) => renderSessionRow(s, { showSubtitle: true }))}
          </div>
        ) : (
          sections.map(({ key, title, path, tooltip, list }) => {
            // While filtering every folder is shown open, so matches are never hidden.
            const isOpen = !!needle || !collapsed.has(key)
            return (
              <div className="sidebar-group" key={key}>
                <div className="group-row">
                  <h3 title={tooltip} className="group-title">
                    <button
                      type="button"
                      className="group-header"
                      aria-expanded={isOpen}
                      onClick={() => toggle(key)}
                    >
                      <Icon name={isOpen ? 'chevronDown' : 'chevronRight'} size={14} />
                      <span className="group-name">{title}</span>
                      {!isOpen && (
                        <span className="group-count" aria-hidden="true">
                          {list.length}
                        </span>
                      )}
                    </button>
                  </h3>
                  {path && (
                    <button
                      type="button"
                      className="icon-button group-new"
                      aria-label={t('newSessionIn', { name: title })}
                      title={t('newSessionIn', { name: path })}
                      onClick={() => void createNew(path)}
                    >
                      <Icon name="plus" size={14} />
                    </button>
                  )}
                </div>
                {isOpen &&
                  list.map((s) => renderSessionRow(s, { showSubtitle: false, sectionKey: key }))}
              </div>
            )
          })
        )}
        {archivedList.length > 0 && (
          <div className="sidebar-group sidebar-archived">
            <button
              type="button"
              className="group-header"
              aria-expanded={archivedOpen}
              onClick={() => setArchivedOpen((o) => !o)}
            >
              <Icon name={archivedOpen ? 'chevronDown' : 'chevronRight'} size={14} />
              <span className="group-name">{t('archivedCount', { n: archivedList.length })}</span>
            </button>
            {archivedOpen &&
              archivedList.map((s) => {
                const name = s.title || s.sessionId.slice(0, 8)
                return (
                  <div key={s.sessionId} className="sidebar-row archived">
                    <button
                      type="button"
                      className={`sidebar-item${s.sessionId === activeId ? ' active' : ''}`}
                      aria-current={s.sessionId === activeId ? 'true' : undefined}
                      onClick={() => void open(s)}
                      aria-disabled={unavailable(s) || undefined}
                      title={unavailable(s) ? t('MCP_NO_LOAD') : s.title}
                    >
                      {s.fork ? (
                        <Icon name="branch" size={13} className="item-pin fork-status" />
                      ) : (
                        <span className="item-status" aria-hidden="true" />
                      )}
                      <span className="item-title">{name}</span>
                    </button>
                    <button
                      type="button"
                      className="item-unarchive"
                      aria-label={t('unarchiveItem', { name })}
                      title={t('unarchive')}
                      onClick={() => void unarchive(s)}
                    >
                      {t('unarchive')}
                    </button>
                  </div>
                )
              })}
          </div>
        )}
      </div>
      {menu && (
        <ContextMenu
          label={t('sessionActions')}
          position={menu}
          trigger={menu.opener}
          onClose={() => setMenu(null)}
          items={[
            {
              id: 'rename',
              label: t('renameSession'),
              icon: <Icon name="pencil" size={14} />,
              run: () => setEditing(menu.s.sessionId)
            },
            {
              id: 'pin',
              label: t(pinOrder.has(menu.s.sessionId) ? 'unpinSession' : 'pinSession'),
              icon: <Icon name="pin" size={14} />,
              run: () => togglePin(menu.s.sessionId)
            },
            {
              id: 'star',
              label: safeStarLabel(menu.s.labels?.starred, zh),
              icon: <Icon name="star" size={14} />,
              run: () => void changeLabels(menu.s.sessionId, { starred: !menu.s.labels?.starred })
            },
            {
              id: 'labels',
              label: zh ? '标签与分组' : 'Tags and group',
              icon: <Icon name="tag" size={14} />,
              run: () => organize({ ...menu, opener: menu.opener ?? null })
            },
            ...(loadedSet.has(menu.s.sessionId) && onCloseSession && menu.s.archivedAt === undefined
              ? [
                  {
                    id: 'close',
                    label: t('closeSession'),
                    icon: <Icon name="x" size={14} />,
                    disabled: !canClose(menu.s.sessionId),
                    description: !canClose(menu.s.sessionId) ? t('closeRunning') : undefined,
                    run: () => void closeWorker(menu.s, menu.opener)
                  }
                ]
              : []),
            {
              id: 'archive',
              label: t('archive'),
              icon: <Icon name="archive" size={14} />,
              disabled: !canClose(menu.s.sessionId),
              description: !canClose(menu.s.sessionId) ? t('archiveRunning') : undefined,
              run: () => void archive(menu.s, menu.opener)
            }
          ]}
        />
      )}
      {organizing && (
        <LabelsEditor
          key={organizing.s.sessionId}
          {...organizing}
          zh={zh}
          save={changeLabels}
          close={() => organize(null)}
        />
      )}
      {!!globalApps?.length && (
        <div className="sidebar-apps">
          <div>{zh ? '应用' : 'Apps'}</div>
          {globalApps.map((entry) => (
            <button
              key={entry.id}
              title={entry.server}
              className="sidebar-item"
              onClick={() => onApp?.(entry)}
            >
              <Icon name="grid" size={15} />
              <span className="item-title">{entry.title}</span>
            </button>
          ))}
        </div>
      )}
      <ScheduleEntry />
      {onSettings && (
        <div className="sidebar-foot">
          <button
            type="button"
            className={`sidebar-settings${settingsOpen ? ' on' : ''}`}
            aria-label={t('settings')}
            title={t('settingsTip')}
            onClick={onSettings}
          >
            <Icon name="gear" size={15} />
            <span>{t('settings')}</span>
          </button>
        </div>
      )}
      {onResize && width !== undefined && (
        <div
          className="sidebar-resize"
          role="separator"
          aria-label={t('resizeSidebar')}
          aria-orientation="vertical"
          aria-valuenow={width}
          aria-valuemin={SIDEBAR_MIN}
          aria-valuemax={SIDEBAR_MAX}
          tabIndex={0}
          title={t('resizeTip')}
          onKeyDown={onSeparatorKey}
          onDoubleClick={() => resizeTo(SIDEBAR_DEFAULT)}
          onPointerDown={(e) => {
            drag.current = { x: e.clientX, width }
            e.currentTarget.setPointerCapture?.(e.pointerId)
            document.body.classList.add('resizing')
          }}
          onPointerMove={(e) => {
            if (drag.current) resizeTo(drag.current.width + e.clientX - drag.current.x)
          }}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        />
      )}
    </nav>
  )
})

function safeStarLabel(star: boolean | undefined, zh: boolean): string {
  return star ? (zh ? '取消收藏' : 'Unstar') : zh ? '收藏' : 'Star'
}
function LabelsEditor({
  s,
  zh,
  x,
  y,
  opener,
  save,
  close
}: {
  s: SessionSummary
  zh: boolean
  x: number
  y: number
  opener: HTMLElement | null
  save: (id: string, patch: ConversationLabels) => Promise<boolean>
  close: () => void
}): React.JSX.Element {
  const node = useRef<HTMLDialogElement>(null)
  const [tags, setTags] = useState(s.labels?.tags?.join(zh ? '，' : ', ') ?? '')
  const [group, setGroup] = useState(s.labels?.conversationGroupId ?? '')
  const [busy, setBusy] = useState(false)
  const [failed, fail] = useState(false)
  const values = tags
    .split(/[,，]/)
    .map((v) => v.trim())
    .filter(Boolean)
  const invalid = values.length > 20 || values.some((v) => v.length > 48)
  const finish = (): void => {
    close()
    opener?.focus()
  }
  useEffect(() => {
    const el = node.current
    if (!el) return
    if (el.showModal) el.showModal()
    else el.setAttribute('open', '')
    el.querySelector('input')?.focus()
    return () => el.close?.()
  }, [])
  return (
    <dialog
      ref={node}
      className="labels-editor"
      aria-labelledby="labels-title"
      style={{
        left: Math.max(8, Math.min(window.innerWidth - 306, x)),
        top: Math.max(8, Math.min(window.innerHeight - 316, y))
      }}
      onCancel={finish}
      onClick={(e) => {
        if (e.target === e.currentTarget) finish()
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (invalid || busy) return
          setBusy(true)
          void save(s.sessionId, { tags: values, conversationGroupId: group.trim() }).then((ok) => {
            if (ok) finish()
            else {
              setBusy(false)
              fail(true)
            }
          })
        }}
      >
        <header>
          <strong id="labels-title">{zh ? '标签与分组' : 'Tags and group'}</strong>
          <button
            type="button"
            className="icon-button"
            aria-label={zh ? '关闭' : 'Close'}
            onClick={finish}
          >
            <Icon name="x" size={16} />
          </button>
        </header>
        <label>
          {zh ? '标签' : 'Tags'}
          <input
            value={tags}
            placeholder={zh ? '用逗号分隔' : 'Separate with commas'}
            onChange={(e) => setTags(e.target.value)}
            aria-invalid={invalid}
          />
        </label>
        <label>
          {zh ? '分组' : 'Group'}
          <input value={group} maxLength={80} onChange={(e) => setGroup(e.target.value)} />
        </label>
        {(invalid || failed) && (
          <p role="alert">
            {invalid
              ? zh
                ? '最多 20 个标签，每个不超过 48 个字符。'
                : 'Up to 20 tags, 48 characters each.'
              : zh
                ? '保存失败，请重试。'
                : 'Unable to save. Try again.'}
          </p>
        )}
        <footer>
          <span>{zh ? '仅保存在本机' : 'Stored on this device'}</span>
          <button className="btn primary" disabled={busy || invalid}>
            {zh ? '保存' : 'Save'}
          </button>
        </footer>
      </form>
    </dialog>
  )
}
