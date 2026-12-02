import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { AgyApi } from '../../../shared/ipc-contract'
import { folderName, normalizeCwd } from '../../../shared/paths'
import type { SessionInit, SessionSummary, SessionView } from '../../../shared/types'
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
function buildSections(sessions: SessionSummary[], t: Translate): Section[] {
  const groups = new Map<string, { path: string; list: SessionSummary[] }>()
  const loose: SessionSummary[] = []
  for (const raw of sessions) {
    // A worktree session sits with the folder it was made from.
    const home = raw.originFolder ?? raw.cwd
    const s = home ? { ...raw, cwd: normalizeCwd(home) } : raw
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
  if (loose.length) sections.push({ key: ':conversations', title: t('conversations'), list: loose })
  return sections
}

/** The per-session menu: opened by right-click or by the hover "more" button. */
function SessionMenu({
  x,
  y,
  running,
  opener,
  onArchive,
  onClose
}: {
  x: number
  y: number
  running: boolean
  /** Clicks on it are the opener's own toggle, not an outside click. */
  opener: HTMLElement | null
  onArchive: () => void
  onClose: () => void
}): React.JSX.Element {
  const { t } = useI18n()
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current
    el?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus()
    if (el && !el.contains(document.activeElement)) el.focus()
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onClose()
      }
    }
    const onDown = (e: MouseEvent): void => {
      const target = e.target as Node
      if (!el?.contains(target) && !opener?.contains(target)) onClose()
    }
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('mousedown', onDown, true)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      document.removeEventListener('mousedown', onDown, true)
    }
  }, [onClose, opener])
  return createPortal(
    <div
      ref={ref}
      className="menu session-menu"
      role="menu"
      tabIndex={-1}
      style={{ left: x, top: y }}
    >
      <button
        type="button"
        role="menuitem"
        className="menu-item"
        disabled={running}
        title={running ? t('archiveRunning') : undefined}
        onClick={onArchive}
      >
        <Icon name="archive" size={14} />
        <span>{t('archive')}</span>
        {running && <span className="desc">{t('archiveRunning')}</span>}
      </button>
    </div>,
    document.body
  )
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

export function Sidebar({
  api,
  activeId,
  openIds = [],
  onOpen,
  onList,
  onActivate,
  onSelect,
  onNew,
  views = {},
  refreshKey = '',
  width,
  onResize,
  onSettings,
  settingsOpen = false
}: {
  api: AgyApi
  activeId: string | null
  /** Sessions already open in this window: clicking them only switches to them. */
  openIds?: string[]
  onOpen: (init: SessionInit, cwd: string) => void
  /** Receives every list this sidebar loads (the right rail reads worktree info from it). */
  onList?: (list: SessionSummary[]) => void
  onActivate?: (id: string) => void
  /** When given, the parent owns opening/loading (instant open + loading state). */
  onSelect?: (s: SessionSummary) => void
  /** When given, "New session" hands off to the parent (welcome composer), with the folder
   *  when it came from a folder's own button. */
  onNew?: (folder?: string) => void
  /** Live views of open sessions, for the running / loading indicators. */
  views?: Record<string, SessionView>
  /** Bump to re-read the session list (e.g. after a session was created). */
  refreshKey?: number | string
  /** Current width in px; with onResize the right edge becomes a drag/keyboard separator. */
  width?: number
  onResize?: (width: number) => void
  /** Opens the settings page (footer gear button). */
  onSettings?: () => void
  settingsOpen?: boolean
}): React.JSX.Element {
  const { t, lang } = useI18n()
  const [sessions, setSessions] = useState<SessionSummary[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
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
        if (e.type === 'sessions') void refresh()
      }),
    [api, refresh]
  )

  const closeMenu = useCallback(() => {
    setMenu((m) => {
      m?.opener?.focus()
      return null
    })
  }, [])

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

  const open = async (s: SessionSummary): Promise<void> => {
    // Re-loading an open session would replay its history over the live view (and the
    // main process refuses it mid-turn), so an open session is just brought to front.
    if (openIds.includes(s.sessionId)) {
      onActivate?.(s.sessionId)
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

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'n') {
        e.preventDefault()
        void createNew()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [createNew])

  const toggle = (key: string): void =>
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  const needle = query.trim().toLowerCase()
  const matching = needle
    ? sessions.filter((s) => (s.title || s.sessionId).toLowerCase().includes(needle))
    : sessions
  const shown = matching.filter((s) => s.archivedAt === undefined)
  const archivedList = matching
    .filter((s) => s.archivedAt !== undefined)
    .sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0))
  const sections = buildSections(shown, t)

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
    <nav className="sidebar" aria-label={t('sessions')}>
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
      <div className="sidebar-list">
        {!loaded && <div className="sidebar-loading">{t('loadingSessions')}</div>}
        {loaded && needle && sections.length === 0 && (
          <div className="sidebar-loading">{t('noMatch', { query: query.trim() })}</div>
        )}
        {sections.map(({ key, title, path, tooltip, list }) => {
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
                list.map((s) => {
                  const v = views[s.sessionId]
                  const status = v?.running ? 'running' : v?.loading ? 'loading' : null
                  return (
                    <div
                      key={s.sessionId}
                      className="sidebar-row"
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
                        className={`sidebar-item${s.sessionId === activeId ? ' active' : ''}`}
                        aria-current={s.sessionId === activeId ? 'true' : undefined}
                        onClick={() => void open(s)}
                        title={s.title}
                      >
                        {status ? (
                          <span
                            className="item-status running"
                            role="img"
                            aria-label={status === 'running' ? t('running') : t('loading')}
                          />
                        ) : (
                          <span className="item-status" aria-hidden="true" />
                        )}
                        <span className="item-title">{s.title || s.sessionId.slice(0, 8)}</span>
                        <WorktreeLabel s={s} />
                        {s.updatedAt && (
                          <span className="item-time">
                            {relativeTime(s.updatedAt, Date.now(), lang)}
                          </span>
                        )}
                      </button>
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
                            closeMenu()
                            return
                          }
                          const r = e.currentTarget.getBoundingClientRect()
                          setMenu({ s, x: r.left, y: r.bottom + 4, opener: e.currentTarget })
                        }}
                      >
                        <Icon name="more" size={14} />
                      </button>
                    </div>
                  )
                })}
            </div>
          )
        })}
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
                      title={s.title}
                    >
                      <span className="item-status" aria-hidden="true" />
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
        <SessionMenu
          x={menu.x}
          y={menu.y}
          running={!!views[menu.s.sessionId]?.running}
          opener={menu.opener}
          onArchive={() => void archive(menu.s, menu.opener)}
          onClose={closeMenu}
        />
      )}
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
}
