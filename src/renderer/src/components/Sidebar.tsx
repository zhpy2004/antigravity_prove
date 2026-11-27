import { useCallback, useEffect, useState } from 'react'
import type { AgyApi } from '../../../shared/ipc-contract'
import { folderName, normalizeCwd } from '../../../shared/paths'
import type { SessionInit, SessionSummary, SessionView } from '../../../shared/types'
import { relativeTime } from '../time'
import { Icon } from './Icon'

interface Section {
  key: string
  title: string
  tooltip?: string
  list: SessionSummary[]
}

/** agy spells one folder several ways (E:/x, /E:/x, /E%3A/x): group on the normalized path. */
function buildSections(sessions: SessionSummary[]): Section[] {
  const groups = new Map<string, { path: string; list: SessionSummary[] }>()
  const loose: SessionSummary[] = []
  for (const raw of sessions) {
    const s = raw.cwd ? { ...raw, cwd: normalizeCwd(raw.cwd) } : raw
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
    title: path ? folderName(path) : 'No folder',
    tooltip: path || undefined,
    list
  }))
  if (loose.length) sections.push({ key: ':conversations', title: 'Conversations', list: loose })
  return sections
}

export function Sidebar({
  api,
  activeId,
  openIds = [],
  onOpen,
  onActivate,
  onSelect,
  onNew,
  views = {},
  refreshKey = ''
}: {
  api: AgyApi
  activeId: string | null
  /** Sessions already open in this window: clicking them only switches to them. */
  openIds?: string[]
  onOpen: (init: SessionInit, cwd: string) => void
  onActivate?: (id: string) => void
  /** When given, the parent owns opening/loading (instant open + loading state). */
  onSelect?: (s: SessionSummary) => void
  /** When given, "New session" hands off to the parent (welcome composer). */
  onNew?: () => void
  /** Live views of open sessions, for the running / loading indicators. */
  views?: Record<string, SessionView>
  /** Bump to re-read the session list (e.g. after a session was created). */
  refreshKey?: number | string
}): React.JSX.Element {
  const [sessions, setSessions] = useState<SessionSummary[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())

  const refresh = useCallback(async () => {
    try {
      setSessions(await api.listSessions())
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [api])

  // Subscribe-style effect with a cancel flag (state is only set after the await).
  useEffect(() => {
    let live = true
    api.listSessions().then(
      (list) => {
        if (!live) return
        setSessions(list)
        setError(null)
        setLoaded(true)
      },
      (e: unknown) => {
        if (!live) return
        setError(e instanceof Error ? e.message : String(e))
        setLoaded(true)
      }
    )
    return () => {
      live = false
    }
  }, [api, refreshKey])

  // Fallback when no parent flow is given: pick a folder and create the session at once.
  const createNew = useCallback(async () => {
    if (onNew) {
      onNew()
      return
    }
    if (busy) return
    setBusy(true)
    try {
      const cwd = await api.pickFolder()
      if (!cwd) return
      const init = await api.newSession(cwd)
      onOpen(init, cwd)
      void refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }, [api, busy, onNew, onOpen, refresh])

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

  return (
    <nav className="sidebar" aria-label="Sessions">
      <div className="sidebar-head">
        <button
          type="button"
          className="sidebar-new"
          onClick={() => void createNew()}
          disabled={busy}
          aria-label="New session"
          title="New session (Ctrl+N)"
        >
          <Icon name="plus" />
          <span>New session</span>
          <span className="kbd" aria-hidden="true">
            Ctrl+N
          </span>
        </button>
      </div>
      {error && (
        <div className="sidebar-error" role="alert" title={error}>
          {error}
        </div>
      )}
      <div className="sidebar-list">
        {!loaded && <div className="sidebar-loading">Loading sessions…</div>}
        {buildSections(sessions).map(({ key, title, tooltip, list }) => {
          const isOpen = !collapsed.has(key)
          return (
            <div className="sidebar-group" key={key}>
              <h3 title={tooltip} className="group-title">
                <button
                  type="button"
                  className="group-header"
                  aria-expanded={isOpen}
                  onClick={() => toggle(key)}
                >
                  <Icon name={isOpen ? 'chevronDown' : 'chevronRight'} size={14} />
                  <span className="group-name">{title}</span>
                </button>
              </h3>
              {isOpen &&
                list.map((s) => {
                  const v = views[s.sessionId]
                  const status = v?.running ? 'running' : v?.loading ? 'loading' : null
                  return (
                    <button
                      type="button"
                      key={s.sessionId}
                      className={`sidebar-item${s.sessionId === activeId ? ' active' : ''}`}
                      aria-current={s.sessionId === activeId ? 'true' : undefined}
                      onClick={() => void open(s)}
                      title={s.title}
                    >
                      {status ? (
                        <span
                          className="item-status running"
                          role="img"
                          aria-label={status === 'running' ? 'Running' : 'Loading'}
                        />
                      ) : (
                        <span className="item-status" aria-hidden="true" />
                      )}
                      <span className="item-title">{s.title || s.sessionId.slice(0, 8)}</span>
                      {s.updatedAt && (
                        <span className="item-time">{relativeTime(s.updatedAt)}</span>
                      )}
                    </button>
                  )
                })}
            </div>
          )
        })}
      </div>
    </nav>
  )
}
