import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { parseUnifiedDiff } from '../../shared/diff-parse'
import type { AgyApi } from '../../shared/ipc-contract'
import type { ChangesSummary, DiffFile, DiffRequest, DiffResult } from '../../shared/git-types'
import type { SessionView } from '../../shared/types'

/** Edits can land in bursts; one refresh covers the burst. */
const EDIT_DEBOUNCE_MS = 1000
const POLL_MS = 10_000

/**
 * The active session's git changes, kept fresh: on load, after an edit/execute tool completes
 * (debounced), at turn end, when the window gets focus, and every 10 s while the Diff pane is
 * open. The summary belongs to one session + folder; a response for a previous one is dropped.
 */
export function useGitChanges(
  api: AgyApi,
  view: SessionView | undefined,
  o: { paneOpen: boolean }
): { summary: ChangesSummary | null; refresh(): void } {
  const sessionId = view?.sessionId
  const cwd = view?.cwd
  const key = sessionId && cwd ? `${sessionId}\n${cwd}` : null
  const [store, setStore] = useState<Record<string, ChangesSummary>>({})
  // Per-key request counter: only the latest response for a key is accepted.
  const seq = useRef<Record<string, number>>({})

  const refresh = useCallback((): void => {
    if (!sessionId || !cwd) return
    const asked = `${sessionId}\n${cwd}`
    const n = (seq.current[asked] = (seq.current[asked] ?? 0) + 1)
    api.gitChanges(sessionId, cwd).then(
      (summary) => {
        if (seq.current[asked] === n)
          // An identical summary keeps the old object, so nothing downstream re-renders or refetches.
          setStore((m) =>
            m[asked] && JSON.stringify(m[asked]) === JSON.stringify(summary)
              ? m
              : { ...m, [asked]: summary }
          )
      },
      () => {
        /* keep the last summary */
      }
    )
  }, [api, sessionId, cwd])
  const refreshRef = useRef(refresh)
  useEffect(() => {
    refreshRef.current = refresh
  }, [refresh])

  // Load when the session or its folder changes.
  useEffect(() => {
    refresh()
  }, [refresh])

  // An edit or command tool finished: refresh once per burst.
  const seen = useRef<{ id: string | undefined; ids: Set<string> }>({
    id: undefined,
    ids: new Set()
  })
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const items = view?.items
  useEffect(() => {
    const fresh = seen.current.id !== sessionId
    if (fresh) seen.current = { id: sessionId, ids: new Set() }
    let found = false
    for (const it of items ?? []) {
      if (it.type !== 'tool' || it.status !== 'completed') continue
      if (it.kind !== 'edit' && it.kind !== 'execute') continue
      if (seen.current.ids.has(it.id)) continue
      seen.current.ids.add(it.id)
      found = true
    }
    // Tools already finished when the session was first shown are not news.
    if (!found || fresh || timer.current) return
    timer.current = setTimeout(() => {
      timer.current = null
      refreshRef.current()
    }, EDIT_DEBOUNCE_MS)
  }, [items, sessionId])
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
      timer.current = null
    },
    [sessionId]
  )

  // Turn end.
  const running = view?.running ?? false
  const prevRunning = useRef<{ id: string | undefined; running: boolean }>({
    id: undefined,
    running: false
  })
  useEffect(() => {
    const prev = prevRunning.current
    prevRunning.current = { id: sessionId, running }
    if (prev.id === sessionId && prev.running && !running) refreshRef.current()
  }, [running, sessionId])

  // Back to the window (after editing elsewhere).
  useEffect(() => {
    const onFocus = (): void => refreshRef.current()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [])

  // The open pane stays live while the user edits outside the app.
  const { paneOpen } = o
  useEffect(() => {
    if (!paneOpen || !key) return
    const id = setInterval(() => refreshRef.current(), POLL_MS)
    return () => clearInterval(id)
  }, [paneOpen, key])

  return { summary: (key && store[key]) || null, refresh }
}

const NO_FILES: DiffFile[] = []

function sameDiff(a: DiffResult, b: DiffResult): boolean {
  return (
    a.patch === b.patch &&
    JSON.stringify(a.commits) === JSON.stringify(b.commits) &&
    a.olderCommits === b.olderCommits &&
    JSON.stringify(a.base) === JSON.stringify(b.base) &&
    JSON.stringify(a.files) === JSON.stringify(b.files) &&
    a.dirty === b.dirty &&
    JSON.stringify(a.repo) === JSON.stringify(b.repo)
  )
}

/**
 * The patch for one request. It refetches when the session, folder or request changes and
 * whenever `refreshKey` changes; the last result stays visible while the next one loads.
 * Only the latest request may answer, and a result belongs to one session + folder.
 */
export function useGitDiff(
  api: AgyApi,
  view: SessionView | undefined,
  req: DiffRequest,
  refreshKey: unknown,
  active = true
): { result: DiffResult | null; files: DiffFile[]; loading: boolean; error: string | null } {
  const sessionId = view?.sessionId
  const cwd = view?.cwd
  const key =
    sessionId && cwd
      ? `${sessionId}
${cwd}`
      : null
  const reqKey = JSON.stringify(req)
  const [state, setState] = useState<{
    key: string
    result: DiffResult | null
    error: string | null
    /** What the answer was for, to tell whether a newer ask is still out. */
    for: { reqKey: string; refreshKey: unknown }
  } | null>(null)
  const seq = useRef(0)

  useEffect(() => {
    if (!active || !sessionId || !cwd || !key) return
    const n = ++seq.current
    const asked = { reqKey, refreshKey }
    api.gitDiff(sessionId, cwd, JSON.parse(reqKey) as DiffRequest).then(
      (result) => {
        if (seq.current === n)
          setState((s) => ({
            key,
            // Same patch, commits and base: keep the previous object so parsed files and rows are reused.
            result: s?.key === key && s.result && sameDiff(s.result, result) ? s.result : result,
            error: null,
            for: asked
          }))
      },
      (e: unknown) => {
        if (seq.current !== n) return
        const error = e instanceof Error ? e.message : String(e)
        setState((s) => ({ key, result: s?.key === key ? s.result : null, error, for: asked }))
      }
    )
  }, [active, api, sessionId, cwd, key, reqKey, refreshKey])

  const mine = state && state.key === key ? state : null
  const result = mine?.result ?? null
  const files = useMemo(() => (result ? parseUnifiedDiff(result.patch) : NO_FILES), [result])
  const current = !!mine && mine.for.reqKey === reqKey && Object.is(mine.for.refreshKey, refreshKey)
  return { result, files, loading: !!key && !current, error: mine?.error ?? null }
}

export type PrState = Awaited<ReturnType<AgyApi['gitPr']>>

/**
 * gh status, the PR of the session's branch and push / dirty state. Fetched when the session
 * opens, at turn end, when the window gets focus and when the main process announces a PR for
 * this session. The state belongs to one session + folder; an older response is dropped.
 */
export function usePr(
  api: AgyApi,
  view: SessionView | undefined
): { state: PrState | null; error: boolean; refresh(): void } {
  const sessionId = view?.sessionId
  const cwd = view?.cwd
  const key = sessionId && cwd ? `${sessionId}\n${cwd}` : null
  const [store, setStore] = useState<Record<string, PrState>>({})
  const [failed, setFailed] = useState<Record<string, boolean>>({})
  const seq = useRef<Record<string, number>>({})

  const refresh = useCallback((): void => {
    if (!sessionId || !cwd) return
    const asked = `${sessionId}\n${cwd}`
    const n = (seq.current[asked] = (seq.current[asked] ?? 0) + 1)
    api.gitPr(sessionId, cwd).then(
      (s) => {
        if (seq.current[asked] !== n) return
        setStore((m) => ({ ...m, [asked]: s }))
        setFailed((m) => ({ ...m, [asked]: false }))
      },
      () => {
        // The last state (if any) stays; the caller can say it is stale and offer a retry.
        if (seq.current[asked] === n) setFailed((m) => ({ ...m, [asked]: true }))
      }
    )
  }, [api, sessionId, cwd])
  const refreshRef = useRef(refresh)
  useEffect(() => {
    refreshRef.current = refresh
  }, [refresh])

  useEffect(() => {
    refresh()
  }, [refresh])

  // Turn end: the agent may have committed, pushed or opened the PR.
  const running = view?.running ?? false
  const prev = useRef<{ id: string | undefined; running: boolean }>({
    id: undefined,
    running: false
  })
  useEffect(() => {
    const p = prev.current
    prev.current = { id: sessionId, running }
    if (p.id === sessionId && p.running && !running) refreshRef.current()
  }, [running, sessionId])

  useEffect(() => {
    const onFocus = (): void => refreshRef.current()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [])

  useEffect(
    () =>
      api.onHost((e) => {
        if (e.type === 'pr' && e.sessionId === sessionId) refreshRef.current()
      }),
    [api, sessionId]
  )

  return { state: (key && store[key]) || null, error: !!key && !!failed[key], refresh }
}
