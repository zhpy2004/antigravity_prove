import { useCallback, useEffect, useReducer, useRef } from 'react'
import {
  coalesceManagerEvents,
  isImmediateManagerEvent,
  type StampedManagerEvent
} from '../../shared/event-batch'
import type { AgyApi } from '../../shared/ipc-contract'
import { applyHostEvent, applyUpdate, emptyView } from '../../shared/transcript'
import type {
  ManagerEvent,
  QueuedPrompt,
  SessionInit,
  SessionSummary,
  SessionView,
  SlashCommand,
  TranscriptItem
} from '../../shared/types'

export type SessionStatus = 'running' | 'loading' | 'attention'

interface State {
  views: Record<string, SessionView>
  queues: Record<string, QueuedPrompt[]>
  sessionStatuses: Record<string, SessionStatus>
  attention: Record<string, true>
  runningIds: string
  liveCommands: SlashCommand[] | undefined
  activeId: string | null
  open: string[] // opened sessions, in tab order
  restarting: boolean
}

type Action =
  | { type: 'event'; e: ManagerEvent; now?: number }
  | { type: 'events'; batch: StampedManagerEvent[] }
  | { type: 'open'; init: SessionInit; cwd?: string; keepActive?: boolean }
  | { type: 'active'; id: string }
  | { type: 'deactivate' } // back to the welcome screen
  | { type: 'reset'; id: string } // about to re-load: agy will replay the whole history
  | { type: 'loading'; id: string; cwd: string; title?: string; source?: 'desktop' | 'app' }
  | { type: 'snapshot'; id: string; items: TranscriptItem[] }
  | { type: 'fallbackLoad'; id: string }
  | { type: 'loadFailed'; id: string; message: string; worktreeGone?: boolean }
  | { type: 'restarting'; value: boolean }

function statusOf(v: SessionView | undefined, hasAttention = false): SessionStatus | undefined {
  if (!v) return hasAttention ? 'attention' : undefined
  return v.running ? 'running' : v.loading ? 'loading' : hasAttention ? 'attention' : undefined
}

function withViewMeta(
  s: State,
  views: Record<string, SessionView>,
  id: string,
  prev: SessionView | undefined,
  next: SessionView,
  attention: Record<string, true> = s.attention
): Pick<State, 'views' | 'sessionStatuses' | 'attention' | 'runningIds' | 'liveCommands'> {
  let sessionStatuses = s.sessionStatuses
  const prevStatus = statusOf(prev, !!s.attention[id])
  const nextStatus = statusOf(next, !!attention[id])
  if (prevStatus !== nextStatus) {
    sessionStatuses = { ...s.sessionStatuses }
    if (nextStatus) sessionStatuses[id] = nextStatus
    else delete sessionStatuses[id]
  }
  let runningIds = s.runningIds
  if (!!prev?.running !== !!next.running) {
    runningIds = Object.values(views)
      .filter((v) => v.running)
      .map((v) => v.sessionId)
      .sort()
      .join(',')
  }
  let liveCommands = s.liveCommands
  if (next.commands.length && next.commands !== prev?.commands) {
    liveCommands = next.commands
  }
  return { views, sessionStatuses, attention, runningIds, liveCommands }
}

function applyOneEvent(s: State, e: ManagerEvent, now?: number): State {
  if (e.type === 'queue') return { ...s, queues: { ...s.queues, [e.sessionId]: e.items } }
  const prev = s.views[e.sessionId]
  const view = prev ?? emptyView(e.sessionId)
  const next =
    e.type === 'update' ? applyUpdate(view, e.update, now, e.wakeup) : applyHostEvent(view, e.event)
  let attention = s.attention
  if (e.type === 'host') {
    if (
      e.sessionId !== s.activeId &&
      (e.event.kind === 'wakeup' || (e.event.kind === 'permission' && e.event.wakeup))
    ) {
      if (!attention[e.sessionId]) attention = { ...attention, [e.sessionId]: true }
    } else if (e.event.kind === 'turn_start' && attention[e.sessionId]) {
      attention = { ...attention }
      delete attention[e.sessionId]
    }
  }
  if (next === view && attention === s.attention) return s
  const views = next === view ? s.views : { ...s.views, [e.sessionId]: next }
  return { ...s, ...withViewMeta(s, views, e.sessionId, prev, next, attention) }
}

function reducer(s: State, a: Action): State {
  switch (a.type) {
    case 'event':
      return applyOneEvent(s, a.e, a.now)
    case 'events': {
      let next = s
      for (const item of a.batch) next = applyOneEvent(next, item.e, item.now)
      return next
    }
    case 'open': {
      const { init, cwd, keepActive } = a
      const prev = s.views[init.sessionId]
      const base = prev ?? emptyView(init.sessionId)
      // Keep anything already replayed during session/load; the freshest config wins.
      const view: SessionView = {
        ...base,
        configOptions: init.configOptions.length ? init.configOptions : base.configOptions,
        tierName: init.tierName ?? base.tierName,
        cwd: cwd ?? base.cwd,
        additionalDirectories: init.additionalDirectories
          ? init.additionalDirectories.length
            ? [...init.additionalDirectories]
            : undefined
          : base.additionalDirectories,
        exited: false,
        loading: false,
        connecting: false
      }
      const open = s.open.includes(init.sessionId) ? s.open : [...s.open, init.sessionId]
      const activeId = keepActive && s.activeId ? s.activeId : init.sessionId
      const views = { ...s.views, [init.sessionId]: view }
      return { ...s, ...withViewMeta(s, views, init.sessionId, prev, view), open, activeId }
    }
    case 'active': {
      const target = s.views[a.id]
      if (!target) return s
      if (!s.attention[a.id]) return { ...s, activeId: a.id }
      const attention = { ...s.attention }
      delete attention[a.id]
      return { ...s, ...withViewMeta(s, s.views, a.id, target, target, attention), activeId: a.id }
    }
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
      const views = { ...s.views, [a.id]: fresh }
      return { ...s, ...withViewMeta(s, views, a.id, prev, fresh) }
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
      const views = { ...s.views, [a.id]: view }
      return { ...s, ...withViewMeta(s, views, a.id, prev, view), open, activeId: a.id }
    }
    case 'snapshot': {
      const prev = s.views[a.id]
      if (!prev || !prev.loading) return s
      const view: SessionView = {
        ...prev,
        items: a.items,
        loading: false,
        connecting: true
      }
      const views = { ...s.views, [a.id]: view }
      return { ...s, ...withViewMeta(s, views, a.id, prev, view) }
    }
    case 'fallbackLoad': {
      const prev = s.views[a.id]
      if (!prev) return s
      const view: SessionView = {
        ...emptyView(a.id, {
          cwd: prev.cwd,
          title: prev.title,
          source: prev.source
        }),
        loading: true,
        connecting: false
      }
      const views = { ...s.views, [a.id]: view }
      return { ...s, ...withViewMeta(s, views, a.id, prev, view) }
    }
    case 'loadFailed': {
      const prev = s.views[a.id]
      if (!prev) return s
      // A cleaned-up worktree is not an error: the chat shows a read-only empty state instead.
      if (a.worktreeGone) {
        const gone = { ...prev, loading: false, connecting: false, worktreeGone: true }
        const views = { ...s.views, [a.id]: gone }
        return { ...s, ...withViewMeta(s, views, a.id, prev, gone) }
      }
      const failed = applyHostEvent(
        { ...prev, loading: false, connecting: false },
        { kind: 'turn_error', message: a.message }
      )
      const views = { ...s.views, [a.id]: failed }
      return { ...s, ...withViewMeta(s, views, a.id, prev, failed) }
    }
  }
}

export function useSessions(
  api: AgyApi,
  canResumeSession?: boolean
): {
  views: Record<string, SessionView>
  queues: Record<string, QueuedPrompt[]>
  sessionStatuses: Record<string, SessionStatus>
  runningIds: string
  liveCommands: SlashCommand[] | undefined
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
    sessionStatuses: {},
    attention: {},
    runningIds: '',
    liveCommands: undefined,
    activeId: null,
    open: [],
    restarting: false
  })
  const latest = useRef(state)
  const canResumeRef = useRef(canResumeSession)
  useEffect(() => {
    latest.current = state
    canResumeRef.current = canResumeSession
  })
  const inFlight = useRef<Promise<void> | null>(null)
  const pendingRef = useRef<StampedManagerEvent[]>([])
  const rafRef = useRef<number | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const disposedRef = useRef(false)

  const cancelFrame = useCallback((): void => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const flushPending = useCallback((): void => {
    cancelFrame()
    if (disposedRef.current || pendingRef.current.length === 0) return
    const raw = pendingRef.current
    pendingRef.current = []
    const batch = coalesceManagerEvents(raw)
    if (batch.length > 0) dispatch({ type: 'events', batch })
  }, [cancelFrame])

  const scheduleFlush = useCallback((): void => {
    if (rafRef.current !== null || timerRef.current !== null) return
    if (typeof window.requestAnimationFrame === 'function') {
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null
        flushPending()
      })
    } else {
      timerRef.current = setTimeout(() => {
        timerRef.current = null
        flushPending()
      }, 16)
    }
  }, [flushPending])

  useEffect(() => {
    disposedRef.current = false
    const off = api.onEvent((e) => {
      pendingRef.current.push({ e, now: Date.now() })
      if (isImmediateManagerEvent(e)) flushPending()
      else scheduleFlush()
    })
    return () => {
      disposedRef.current = true
      cancelFrame()
      pendingRef.current = []
      off()
    }
  }, [api, flushPending, scheduleFlush, cancelFrame])

  useEffect(
    () =>
      api.onHost((e) => {
        if (e.type === 'work-open') {
          flushPending()
          dispatch({ type: 'open', cwd: e.cwd, init: e.init, keepActive: true })
        }
      }),
    [api, flushPending]
  )
  const setActive = useCallback(
    (id: string) => {
      flushPending()
      dispatch({ type: 'active', id })
    },
    [flushPending]
  )
  const clearActive = useCallback(() => {
    flushPending()
    dispatch({ type: 'deactivate' })
  }, [flushPending])
  const openSession = useCallback(
    (init: SessionInit, cwd?: string) => {
      flushPending()
      dispatch({ type: 'open', init, cwd })
    },
    [flushPending]
  )
  /** Restart agy once, then re-load every open session (the new agent process knows none of them). */
  const restart = useCallback((): Promise<void> => {
    if (inFlight.current) return inFlight.current
    const run = async (): Promise<void> => {
      flushPending()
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
          flushPending()
          dispatch({ type: 'reset', id })
          try {
            const init = await api.loadSession(id, cwd)
            flushPending()
            dispatch({ type: 'open', init, cwd, keepActive: true })
          } catch (e) {
            flushPending()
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
  }, [api, flushPending])
  const runLoad = useCallback(
    (summary: SessionSummary, id: string, cwd: string): void => {
      api.loadSession(id, cwd).then(
        (init) => {
          flushPending()
          dispatch({ type: 'open', init, cwd, keepActive: latest.current.activeId !== id })
        },
        (e: unknown) => {
          flushPending()
          dispatch({
            type: 'loadFailed',
            id,
            message: e instanceof Error ? e.message : String(e),
            worktreeGone: summary.worktree === 'removed'
          })
        }
      )
    },
    [api, flushPending]
  )
  /** Open a listed session: paint local snapshot + attach via session/resume when supported, else fall back to session/load. */
  const selectSession = useCallback(
    (summary: SessionSummary): void => {
      const id = summary.sessionId
      flushPending()
      if (latest.current.open.includes(id)) {
        dispatch({ type: 'active', id })
        return
      }
      const cwd = summary.cwd ?? ''
      dispatch({ type: 'loading', id, cwd, title: summary.title, source: summary.source })
      if (canResumeRef.current !== true) {
        runLoad(summary, id, cwd)
        return
      }
      void api
        .sessionSnapshot(id)
        .catch(() => null)
        .then((snap) => {
          if (!snap || snap.items.length === 0) {
            runLoad(summary, id, cwd)
            return
          }
          flushPending()
          dispatch({ type: 'snapshot', id, items: snap.items })
          api.resumeSession(id, cwd).then(
            (init) => {
              flushPending()
              dispatch({ type: 'open', init, cwd, keepActive: latest.current.activeId !== id })
            },
            (e: unknown) => {
              flushPending()
              if (summary.worktree === 'removed') {
                dispatch({
                  type: 'loadFailed',
                  id,
                  message: e instanceof Error ? e.message : String(e),
                  worktreeGone: true
                })
                return
              }
              dispatch({ type: 'fallbackLoad', id })
              runLoad(summary, id, cwd)
            }
          )
        })
    },
    [api, flushPending, runLoad]
  )
  return { ...state, setActive, clearActive, openSession, restart, selectSession }
}
