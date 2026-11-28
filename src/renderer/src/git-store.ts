import { useCallback, useEffect, useRef, useState } from 'react'
import type { AgyApi } from '../../shared/ipc-contract'
import type { ChangesSummary } from '../../shared/git-types'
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
        if (seq.current[asked] === n) setStore((m) => ({ ...m, [asked]: summary }))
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
