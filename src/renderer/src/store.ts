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

export type SessionStatus = 'running' | 'needs-attention' | 'unread-done' | 'exited' | 'loading'

interface State {
  views: Record<string, SessionView>
  queues: Record<string, QueuedPrompt[]>
  sessionStatuses: Record<string, SessionStatus>
  unreadDone: Record<string, true>
  errored: Record<string, true>
  loadedIds: string[]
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
  | { type: 'snapshot'; id: string; items: TranscriptItem[]; truncated?: boolean }
  | { type: 'fallbackLoad'; id: string }
  | { type: 'loadFailed'; id: string; message: string; worktreeGone?: boolean }
  | { type: 'loaded'; ids: string[] }
  | { type: 'close'; id: string }
  | { type: 'restarting'; value: boolean }

export function needsAttention(v: SessionView): boolean {
  return (
    v.items?.some(
      (it) =>
        (it.type === 'permission' && it.resolution === undefined) ||
        (it.type === 'ask' && it.answers === undefined && !it.deferred)
    ) ?? false
  )
}

export function sessionStatusOf(
  v: SessionView | undefined,
  flags?: { unreadDone?: boolean; errored?: boolean }
): SessionStatus | undefined {
  if (!v) return undefined
  if (needsAttention(v)) return 'needs-attention'
  if (v.exited || (!v.running && flags?.errored)) return 'exited'
  if (v.running) return 'running'
  if (v.loading) return 'loading'
  if (flags?.unreadDone) return 'unread-done'
  return undefined
}

function withoutKey<T>(map: Record<string, T>, id: string): Record<string, T> {
  if (!Object.hasOwn(map, id)) return map
  const next = { ...map }
  delete next[id]
  return next
}

function withFlag(map: Record<string, true>, id: string, on: boolean): Record<string, true> {
  if (on) return map[id] ? map : { ...map, [id]: true }
  return withoutKey(map, id)
}

function withViewMeta(
  s: State,
  views: Record<string, SessionView>,
  id: string,
  prev: SessionView | undefined,
  next: SessionView,
  unreadDone = s.unreadDone,
  errored = s.errored
): Pick<
  State,
  'views' | 'sessionStatuses' | 'unreadDone' | 'errored' | 'runningIds' | 'liveCommands'
> {
  let sessionStatuses = s.sessionStatuses
  const nextStatus = sessionStatusOf(next, {
    unreadDone: unreadDone[id],
    errored: errored[id]
  })
  if (s.sessionStatuses[id] !== nextStatus) {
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
  return { views, sessionStatuses, unreadDone, errored, runningIds, liveCommands }
}

function applyOneEvent(s: State, e: ManagerEvent, now?: number): State {
  if (e.type === 'queue') return { ...s, queues: { ...s.queues, [e.sessionId]: e.items } }
  const prev = s.views[e.sessionId]
  const view = prev ?? emptyView(e.sessionId)
  const next =
    e.type === 'update' ? applyUpdate(view, e.update, now, e.wakeup) : applyHostEvent(view, e.event)
  let unreadDone = s.unreadDone
  let errored = s.errored
  if (e.type === 'host') {
    if (e.event.kind === 'turn_start') {
      unreadDone = withFlag(unreadDone, e.sessionId, false)
      errored = withFlag(errored, e.sessionId, false)
    } else if (e.event.kind === 'turn_error') {
      unreadDone = withFlag(unreadDone, e.sessionId, false)
      errored = withFlag(errored, e.sessionId, true)
    } else if (e.event.kind === 'agent_exit') {
      unreadDone = withFlag(unreadDone, e.sessionId, false)
    } else if (e.event.kind === 'turn_end') {
      errored = withFlag(errored, e.sessionId, false)
      if (e.event.result.stopReason !== 'cancelled' && e.sessionId !== s.activeId && !next.exited) {
        unreadDone = withFlag(unreadDone, e.sessionId, true)
      }
    } else if (e.event.kind === 'wakeup') {
      if (e.sessionId !== s.activeId && !next.exited) {
        unreadDone = withFlag(unreadDone, e.sessionId, true)
      }
    }
  }
  if (next === view && unreadDone === s.unreadDone && errored === s.errored) return s
  const views = next === view ? s.views : { ...s.views, [e.sessionId]: next }
  return { ...s, ...withViewMeta(s, views, e.sessionId, prev, next, unreadDone, errored) }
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
      const unreadDone =
        activeId === init.sessionId ? withFlag(s.unreadDone, init.sessionId, false) : s.unreadDone
      const errored = withFlag(s.errored, init.sessionId, false)
      const views = { ...s.views, [init.sessionId]: view }
      return {
        ...s,
        ...withViewMeta(s, views, init.sessionId, prev, view, unreadDone, errored),
        open,
        activeId
      }
    }
    case 'active': {
      const target = s.views[a.id]
      if (!target) return s
      const unreadDone = withFlag(s.unreadDone, a.id, false)
      if (unreadDone === s.unreadDone && s.activeId === a.id) return s
      return {
        ...s,
        ...withViewMeta(s, s.views, a.id, target, target, unreadDone, s.errored),
        activeId: a.id
      }
    }
    case 'deactivate':
      return { ...s, activeId: null }
    case 'reset': {
      const prev = s.views[a.id]
      if (!prev) return s
      const fresh = emptyView(a.id, {
        cwd: prev.cwd,
        tierName: prev.tierName,
        configOptions: prev.configOptions,
        snapshotTruncated: false
      })
      const errored = withFlag(s.errored, a.id, false)
      const views = { ...s.views, [a.id]: fresh }
      return {
        ...s,
        ...withViewMeta(s, views, a.id, prev, fresh, s.unreadDone, errored)
      }
    }
    case 'restarting':
      return { ...s, restarting: a.value }
    case 'loaded':
      if (s.loadedIds.length === a.ids.length && s.loadedIds.every((id, i) => id === a.ids[i]))
        return s
      return { ...s, loadedIds: a.ids }
    case 'close': {
      const views = withoutKey(s.views, a.id)
      const queues = withoutKey(s.queues, a.id)
      const sessionStatuses = withoutKey(s.sessionStatuses, a.id)
      const unreadDone = withoutKey(s.unreadDone, a.id)
      const errored = withoutKey(s.errored, a.id)
      const open = s.open.filter((id) => id !== a.id)
      const loadedIds = s.loadedIds.filter((id) => id !== a.id)
      const activeId = s.activeId === a.id ? null : s.activeId
      const runningIds = Object.values(views)
        .filter((v) => v.running)
        .map((v) => v.sessionId)
        .sort()
        .join(',')
      return {
        ...s,
        views,
        queues,
        sessionStatuses,
        unreadDone,
        errored,
        open,
        loadedIds,
        activeId,
        runningIds
      }
    }
    case 'loading': {
      // Show the session right away; agy's history replay fills it in.
      const prev = s.views[a.id]
      const view: SessionView = prev
        ? { ...prev, loading: true }
        : emptyView(a.id, { cwd: a.cwd, title: a.title, loading: true, source: a.source })
      const open = s.open.includes(a.id) ? s.open : [...s.open, a.id]
      const unreadDone = withFlag(s.unreadDone, a.id, false)
      const views = { ...s.views, [a.id]: view }
      return {
        ...s,
        ...withViewMeta(s, views, a.id, prev, view, unreadDone, s.errored),
        open,
        activeId: a.id
      }
    }
    case 'snapshot': {
      const prev = s.views[a.id]
      if (!prev || !prev.loading) return s
      const view: SessionView = {
        ...prev,
        items: a.items,
        loading: false,
        connecting: true,
        snapshotTruncated: a.truncated === true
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
        connecting: false,
        snapshotTruncated: false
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
      const errored = withFlag(s.errored, a.id, true)
      const views = { ...s.views, [a.id]: failed }
      return {
        ...s,
        ...withViewMeta(s, views, a.id, prev, failed, s.unreadDone, errored)
      }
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
  loadedIds: string[]
  runningIds: string
  liveCommands: SlashCommand[] | undefined
  activeId: string | null
  open: string[]
  restarting: boolean
  setActive(id: string): void
  clearActive(): void
  openSession(init: SessionInit, cwd?: string): void
  closeSession(id: string): Promise<void>
  restart(): Promise<void>
  selectSession(s: SessionSummary): void
} {
  const [state, dispatch] = useReducer(reducer, {
    views: {},
    queues: {},
    sessionStatuses: {},
    unreadDone: {},
    errored: {},
    loadedIds: [],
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
  const loadedBroadcastSeen = useRef(false)
  const sessionEpochRef = useRef(new Map<string, number>())
  const bumpEpoch = useCallback((id: string): number => {
    const next = (sessionEpochRef.current.get(id) ?? 0) + 1
    sessionEpochRef.current.set(id, next)
    return next
  }, [])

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

  useEffect(() => {
    let live = true
    api.loadedIds().then(
      (ids) => {
        if (!live || loadedBroadcastSeen.current) return
        dispatch({ type: 'loaded', ids })
      },
      () => {
        /* agent may still be starting; broadcast updates loadedIds once ready */
      }
    )
    return () => {
      live = false
    }
  }, [api])

  useEffect(
    () =>
      api.onHost((e) => {
        if (e.type === 'work-open') {
          flushPending()
          dispatch({ type: 'open', cwd: e.cwd, init: e.init, keepActive: true })
        } else if (e.type === 'loaded') {
          loadedBroadcastSeen.current = true
          dispatch({ type: 'loaded', ids: e.ids })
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
  const closeSession = useCallback(
    async (id: string): Promise<void> => {
      bumpEpoch(id)
      await api.closeSession(id)
      flushPending()
      dispatch({ type: 'close', id })
    },
    [api, bumpEpoch, flushPending]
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
    (summary: SessionSummary, id: string, cwd: string, epoch: number): void => {
      const alive = (): boolean => !disposedRef.current && sessionEpochRef.current.get(id) === epoch
      api.loadSession(id, cwd).then(
        (init) => {
          if (!alive()) return
          flushPending()
          dispatch({ type: 'open', init, cwd, keepActive: latest.current.activeId !== id })
        },
        (e: unknown) => {
          if (!alive()) return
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
      const epoch = bumpEpoch(id)
      const alive = (): boolean => !disposedRef.current && sessionEpochRef.current.get(id) === epoch
      dispatch({ type: 'loading', id, cwd, title: summary.title, source: summary.source })
      if (canResumeRef.current !== true) {
        runLoad(summary, id, cwd, epoch)
        return
      }
      void api
        .sessionSnapshot(id)
        .catch(() => null)
        .then((snap) => {
          if (!alive()) return
          if (!snap || snap.items.length === 0) {
            runLoad(summary, id, cwd, epoch)
            return
          }
          flushPending()
          dispatch({ type: 'snapshot', id, items: snap.items, truncated: snap.truncated })
          api.resumeSession(id, cwd).then(
            (init) => {
              if (!alive()) return
              flushPending()
              dispatch({ type: 'open', init, cwd, keepActive: latest.current.activeId !== id })
            },
            (e: unknown) => {
              if (!alive()) return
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
              runLoad(summary, id, cwd, epoch)
            }
          )
        })
    },
    [api, bumpEpoch, flushPending, runLoad]
  )
  return { ...state, setActive, clearActive, openSession, closeSession, restart, selectSession }
}
