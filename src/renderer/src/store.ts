import { useCallback, useEffect, useReducer } from 'react'
import type { AgyApi } from '../../shared/ipc-contract'
import { applyHostEvent, applyUpdate, emptyView } from '../../shared/transcript'
import type { ManagerEvent, QueuedPrompt, SessionInit, SessionView } from '../../shared/types'

export type ViewMode = 'normal' | 'thinking' | 'verbose'
const MODES: ViewMode[] = ['normal', 'thinking', 'verbose']
export const nextViewMode = (m: ViewMode): ViewMode => MODES[(MODES.indexOf(m) + 1) % MODES.length]

interface State {
  views: Record<string, SessionView>
  queues: Record<string, QueuedPrompt[]>
  activeId: string | null
  open: string[] // opened sessions, in tab order
}

type Action =
  | { type: 'event'; e: ManagerEvent }
  | { type: 'open'; init: SessionInit; cwd?: string }
  | { type: 'active'; id: string }

function reducer(s: State, a: Action): State {
  switch (a.type) {
    case 'event': {
      const { e } = a
      if (e.type === 'queue') return { ...s, queues: { ...s.queues, [e.sessionId]: e.items } }
      const view = s.views[e.sessionId] ?? emptyView(e.sessionId)
      const next = e.type === 'update' ? applyUpdate(view, e.update) : applyHostEvent(view, e.event)
      return next === view ? s : { ...s, views: { ...s.views, [e.sessionId]: next } }
    }
    case 'open': {
      const { init, cwd } = a
      const prev = s.views[init.sessionId] ?? emptyView(init.sessionId)
      // Keep anything already replayed during session/load; the freshest config wins.
      const view: SessionView = {
        ...prev,
        configOptions: init.configOptions.length ? init.configOptions : prev.configOptions,
        tierName: init.tierName ?? prev.tierName,
        cwd: cwd ?? prev.cwd,
        exited: false
      }
      const open = s.open.includes(init.sessionId) ? s.open : [...s.open, init.sessionId]
      return { ...s, views: { ...s.views, [init.sessionId]: view }, open, activeId: init.sessionId }
    }
    case 'active':
      return s.views[a.id] ? { ...s, activeId: a.id } : s
  }
}

export function useSessions(api: AgyApi): {
  views: Record<string, SessionView>
  queues: Record<string, QueuedPrompt[]>
  activeId: string | null
  open: string[]
  setActive(id: string): void
  openSession(init: SessionInit, cwd?: string): void
} {
  const [state, dispatch] = useReducer(reducer, { views: {}, queues: {}, activeId: null, open: [] })
  useEffect(() => api.onEvent((e) => dispatch({ type: 'event', e })), [api])
  const setActive = useCallback((id: string) => dispatch({ type: 'active', id }), [])
  const openSession = useCallback(
    (init: SessionInit, cwd?: string) => dispatch({ type: 'open', init, cwd }),
    []
  )
  return { ...state, setActive, openSession }
}
