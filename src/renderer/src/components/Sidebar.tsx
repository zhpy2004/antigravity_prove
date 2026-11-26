import { useCallback, useEffect, useState } from 'react'
import type { AgyApi } from '../../../shared/ipc-contract'
import { folderName, normalizeCwd } from '../../../shared/paths'
import type { SessionInit, SessionSummary } from '../../../shared/types'

export function Sidebar({
  api,
  activeId,
  openIds = [],
  onOpen,
  onActivate,
  onSelect
}: {
  api: AgyApi
  activeId: string | null
  /** Sessions already open in this window: clicking them only switches to them. */
  openIds?: string[]
  onOpen: (init: SessionInit, cwd: string) => void
  onActivate?: (id: string) => void
  /** When given, the parent owns opening/loading (instant open + loading state). */
  onSelect?: (s: SessionSummary) => void
}): React.JSX.Element {
  const [sessions, setSessions] = useState<SessionSummary[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const refresh = useCallback(async () => {
    try {
      setSessions(await api.listSessions())
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [api])

  // Initial load: subscribe-style effect with a cancel flag (state is only set after the await).
  useEffect(() => {
    let live = true
    api.listSessions().then(
      (list) => live && setSessions(list),
      (e: unknown) => live && setError(e instanceof Error ? e.message : String(e))
    )
    return () => {
      live = false
    }
  }, [api])

  const createNew = useCallback(async () => {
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
  }, [api, busy, onOpen, refresh])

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

  // agy spells one folder several ways (E:/x, /E:/x, /E%3A/x): group on the normalized path.
  // Desktop conversations outside any project go last, under "Conversations".
  const groups = new Map<string, { path: string; list: SessionSummary[] }>()
  const loose: SessionSummary[] = []
  for (const raw of sessions) {
    const s = raw.cwd ? { ...raw, cwd: normalizeCwd(raw.cwd) } : raw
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
  const sections = [...groups].map(([key, { path, list }]) => ({
    key,
    title: path ? folderName(path) : 'No folder',
    tooltip: path || undefined,
    list
  }))
  if (loose.length)
    sections.push({
      key: ':conversations',
      title: 'Conversations',
      tooltip: undefined,
      list: loose
    })

  return (
    <nav className="sidebar" aria-label="Sessions">
      <div className="sidebar-head">
        <button
          type="button"
          className="primary"
          onClick={() => void createNew()}
          disabled={busy}
          title="New session (Ctrl+N)"
        >
          + New
        </button>
      </div>
      {error && (
        <div className="sidebar-error" role="alert">
          {error}
        </div>
      )}
      <div className="sidebar-list">
        {sections.map(({ key, title, tooltip, list }) => (
          <div className="sidebar-group" key={key}>
            <h3 title={tooltip}>{title}</h3>
            {list.map((s) => (
              <button
                type="button"
                key={s.sessionId}
                className={`sidebar-item${s.sessionId === activeId ? ' active' : ''}`}
                aria-current={s.sessionId === activeId ? 'true' : undefined}
                onClick={() => void open(s)}
              >
                {s.title || s.sessionId.slice(0, 8)}
              </button>
            ))}
          </div>
        ))}
      </div>
    </nav>
  )
}
