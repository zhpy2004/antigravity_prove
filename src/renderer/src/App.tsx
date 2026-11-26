import { useEffect, useState } from 'react'
import type { AgyApi } from '../../shared/ipc-contract'
import { Chat } from './components/Chat'
import { Composer } from './components/Composer'
import { PlanBox } from './components/PlanBox'
import { SessionRail } from './components/SessionRail'
import { Sidebar } from './components/Sidebar'
import { nextViewMode, useSessions, type ViewMode } from './store'

const NO_QUEUE: never[] = []

export default function App({ api = window.agy }: { api?: AgyApi }): React.JSX.Element {
  const s = useSessions(api)
  const [mode, setMode] = useState<ViewMode>('normal')
  const view = s.activeId ? s.views[s.activeId] : undefined

  const { open, activeId, setActive } = s
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!e.ctrlKey || e.altKey || e.metaKey) return
      if (!e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault()
        setMode(nextViewMode)
      } else if (e.key === 'Tab' && open.length > 1) {
        e.preventDefault()
        const i = activeId ? open.indexOf(activeId) : -1
        const next = open[(i + (e.shiftKey ? -1 : 1) + open.length) % open.length]
        setActive(next)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, activeId, setActive])

  return (
    <div className="app">
      <Sidebar
        api={api}
        activeId={s.activeId}
        openIds={s.open}
        onOpen={s.openSession}
        onActivate={s.setActive}
        onSelect={s.selectSession}
      />
      <main className="main">
        {view ? (
          <>
            <header className="titlebar">
              <span className="title">{view.title ?? 'New session'}</span>
              <span className="view-mode" title="Ctrl+O cycles the transcript view">
                {mode === 'normal' ? 'Normal' : mode === 'thinking' ? 'Thinking' : 'Verbose'}
              </span>
            </header>
            <Chat
              view={view}
              mode={mode}
              api={api}
              onRestart={() => void s.restart()}
              restarting={s.restarting}
            />
            <PlanBox view={view} sessionId={view.sessionId} api={api} />
            <Composer
              key={view.sessionId}
              view={view}
              sessionId={view.sessionId}
              api={api}
              queue={s.queues[view.sessionId] ?? NO_QUEUE}
            />
          </>
        ) : (
          <div className="empty">
            <p>Start a session with + New (Ctrl+N), or open one from the sidebar.</p>
          </div>
        )}
      </main>
      {view && <SessionRail view={view} api={api} />}
    </div>
  )
}
