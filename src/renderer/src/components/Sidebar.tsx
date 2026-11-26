import { useCallback, useEffect, useState } from 'react'
import type { AgyApi } from '../../../shared/ipc-contract'
import type { SessionInit, SessionSummary } from '../../../shared/types'

export function Sidebar({
  api,
  activeId,
  openIds = [],
  onOpen,
  onActivate
}: {
  api: AgyApi
  activeId: string | null
  /** Sessions already open in this window: clicking them only switches to them. */
  openIds?: string[]
  onOpen: (init: SessionInit, cwd: string) => void
  onActivate?: (id: string) => void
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

  const groups = new Map<string, SessionSummary[]>()
  for (const s of sessions) {
    const key = s.cwd ?? '(no folder)'
    groups.set(key, [...(groups.get(key) ?? []), s])
  }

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
        {[...groups].map(([cwd, list]) => (
          <div className="sidebar-group" key={cwd}>
            <h3 title={cwd}>{cwd}</h3>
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
