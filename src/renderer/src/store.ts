import { useCallback, useEffect, useReducer, useRef } from 'react'
import type { AgyApi } from '../../shared/ipc-contract'
import { applyHostEvent, applyUpdate, emptyView } from '../../shared/transcript'
import type {
  ManagerEvent,
  QueuedPrompt,
  SessionInit,
  SessionSummary,
  SessionView
} from '../../shared/types'

export type ViewMode = 'normal' | 'thinking' | 'verbose'
const MODES: ViewMode[] = ['normal', 'thinking', 'verbose']
export const nextViewMode = (m: ViewMode): ViewMode => MODES[(MODES.indexOf(m) + 1) % MODES.length]

interface State {
  views: Record<string, SessionView>
  queues: Record<string, QueuedPrompt[]>
  activeId: string | null
  open: string[] // opened sessions, in tab order
  restarting: boolean
}

type Action =
  | { type: 'event'; e: ManagerEvent; now?: number }
  | { type: 'open'; init: SessionInit; cwd?: string; keepActive?: boolean }
  | { type: 'active'; id: string }
  | { type: 'deactivate' } // back to the welcome screen
  | { type: 'reset'; id: string } // about to re-load: agy will replay the whole history
  | { type: 'loading'; id: string; cwd: string; title?: string; source?: 'desktop' | 'app' }
  | { type: 'loadFailed'; id: string; message: string; worktreeGone?: boolean }
  | { type: 'restarting'; value: boolean }

function reducer(s: State, a: Action): State {
  switch (a.type) {
    case 'event': {
      const { e } = a
      if (e.type === 'queue') return { ...s, queues: { ...s.queues, [e.sessionId]: e.items } }
      const view = s.views[e.sessionId] ?? emptyView(e.sessionId)
      const next =
        e.type === 'update' ? applyUpdate(view, e.update, a.now) : applyHostEvent(view, e.event)
      return next === view ? s : { ...s, views: { ...s.views, [e.sessionId]: next } }
    }
    case 'open': {
      const { init, cwd, keepActive } = a
      const prev = s.views[init.sessionId] ?? emptyView(init.sessionId)
      // Keep anything already replayed during session/load; the freshest config wins.
      const view: SessionView = {
        ...prev,
        configOptions: init.configOptions.length ? init.configOptions : prev.configOptions,
        tierName: init.tierName ?? prev.tierName,
        cwd: cwd ?? prev.cwd,
        exited: false,
        loading: false
      }
      const open = s.open.includes(init.sessionId) ? s.open : [...s.open, init.sessionId]
      const activeId = keepActive && s.activeId ? s.activeId : init.sessionId
      return { ...s, views: { ...s.views, [init.sessionId]: view }, open, activeId }
    }
    case 'active':
      return s.views[a.id] ? { ...s, activeId: a.id } : s
    case 'deactivate':
      return { ...s, activeId: null }
    case 'reset': {
      const prev = s.views[a.id]
      if (!prev) return s
      const fresh = emptyView(a.id, {
        cwd: prev.cwd,
        tierName: prev.tierName,
        configOptions: prev.configOptions
      })
      return { ...s, views: { ...s.views, [a.id]: fresh } }
    }
    case 'restarting':
      return { ...s, restarting: a.value }
    case 'loading': {
      // Show the session right away; agy's history replay fills it in.
      const prev = s.views[a.id]
      const view: SessionView = prev
        ? { ...prev, loading: true }
        : emptyView(a.id, { cwd: a.cwd, title: a.title, loading: true, source: a.source })
      const open = s.open.includes(a.id) ? s.open : [...s.open, a.id]
      return { ...s, views: { ...s.views, [a.id]: view }, open, activeId: a.id }
    }
    case 'loadFailed': {
      const prev = s.views[a.id]
      if (!prev) return s
      // A cleaned-up worktree is not an error: the chat shows a read-only empty state instead.
      if (a.worktreeGone)
        return {
          ...s,
          views: { ...s.views, [a.id]: { ...prev, loading: false, worktreeGone: true } }
        }
      const failed = applyHostEvent(
        { ...prev, loading: false },
        { kind: 'turn_error', message: a.message }
      )
      return { ...s, views: { ...s.views, [a.id]: failed } }
    }
  }
}

export function useSessions(api: AgyApi): {
  views: Record<string, SessionView>
  queues: Record<string, QueuedPrompt[]>
  activeId: string | null
  open: string[]
  restarting: boolean
  setActive(id: string): void
  clearActive(): void
  openSession(init: SessionInit, cwd?: string): void
  restart(): Promise<void>
  selectSession(s: SessionSummary): void
} {
  const [state, dispatch] = useReducer(reducer, {
    views: {},
    queues: {},
    activeId: null,
    open: [],
    restarting: false
  })
  const latest = useRef(state)
  useEffect(() => {
    latest.current = state
  })
  const inFlight = useRef<Promise<void> | null>(null)
  useEffect(() => api.onEvent((e) => dispatch({ type: 'event', e, now: Date.now() })), [api])
  useEffect(
    () =>
      api.onHost((e) => {
        if (e.type === 'work-open')
          dispatch({ type: 'open', cwd: e.cwd, init: e.init, keepActive: true })
      }),
    [api]
  )
  const setActive = useCallback((id: string) => dispatch({ type: 'active', id }), [])
  const clearActive = useCallback(() => dispatch({ type: 'deactivate' }), [])
  const openSession = useCallback(
    (init: SessionInit, cwd?: string) => dispatch({ type: 'open', init, cwd }),
    []
  )
  /** Restart agy once, then re-load every open session (the new agent process knows none of them). */
  const restart = useCallback((): Promise<void> => {
    if (inFlight.current) return inFlight.current
    const run = async (): Promise<void> => {
      dispatch({ type: 'restarting', value: true })
      try {
        try {
          await api.restartAgent()
        } catch (e) {
          const message = `Restart failed: ${e instanceof Error ? e.message : String(e)}`
          for (const id of latest.current.open)
            dispatch({
              type: 'event',
              e: { sessionId: id, type: 'host', event: { kind: 'turn_error', message } }
            })
          return
        }
        const { open, views } = latest.current
        for (const id of open) {
          const cwd = views[id]?.cwd ?? ''
          dispatch({ type: 'reset', id })
          try {
            const init = await api.loadSession(id, cwd)
            dispatch({ type: 'open', init, cwd, keepActive: true })
          } catch (e) {
            const message = e instanceof Error ? e.message : String(e)
            dispatch({
              type: 'event',
              e: { sessionId: id, type: 'host', event: { kind: 'turn_error', message } }
            })
          }
        }
      } finally {
        dispatch({ type: 'restarting', value: false })
        inFlight.current = null
      }
    }
    inFlight.current = run()
    return inFlight.current
  }, [api])
  /** Open a listed session: switch to it if already open, else show it at once and load it. */
  const selectSession = useCallback(
    (summary: SessionSummary): void => {
      const id = summary.sessionId
      if (latest.current.open.includes(id)) {
        dispatch({ type: 'active', id })
        return
      }
      const cwd = summary.cwd ?? ''
      dispatch({ type: 'loading', id, cwd, title: summary.title, source: summary.source })
      api.loadSession(id, cwd).then(
        (init) => dispatch({ type: 'open', init, cwd }),
        (e: unknown) =>
          dispatch({
            type: 'loadFailed',
            id,
            message: e instanceof Error ? e.message : String(e),
            worktreeGone: summary.worktree === 'removed'
          })
      )
    },
    [api]
  )
  return { ...state, setActive, clearActive, openSession, restart, selectSession }
}
