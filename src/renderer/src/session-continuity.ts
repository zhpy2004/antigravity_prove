import { useCallback, useState, useSyncExternalStore } from 'react'

export interface ScrollState {
  scrollTop: number
  stick: boolean
}

const scrollStates = new Map<string, ScrollState>()
const expandedBySession = new Map<string, Set<string>>()
const viewedBySession = new Map<string, ReadonlySet<string>>()
const diffScrollBySession = new Map<string, number>()
const diffOverridesBySession = new Map<string, Record<string, boolean>>()
const previewScrollByKey = new Map<string, number>()
const listeners = new Map<string, Set<() => void>>()
const EMPTY_SET: ReadonlySet<string> = new Set()

const listenerKey = (sessionId: string, key: string): string => `${sessionId}\0${key}`

function notify(sessionId: string, key: string): void {
  const set = listeners.get(listenerKey(sessionId, key))
  if (!set) return
  for (const fn of set) fn()
}

export function getScrollState(sessionId: string): ScrollState | undefined {
  return scrollStates.get(sessionId)
}

export function setScrollState(sessionId: string, state: ScrollState): void {
  scrollStates.set(sessionId, state)
}

export function getDiffScroll(sessionId: string): number {
  return diffScrollBySession.get(sessionId) ?? 0
}

export function setDiffScroll(sessionId: string, scrollTop: number): void {
  diffScrollBySession.set(sessionId, scrollTop)
}

export function getDiffOverrides(sessionId: string): Record<string, boolean> {
  return diffOverridesBySession.get(sessionId) ?? {}
}

export function setDiffOverrides(sessionId: string, overrides: Record<string, boolean>): void {
  diffOverridesBySession.set(sessionId, overrides)
}

export function getPreviewScroll(sessionId: string, path: string): number {
  return previewScrollByKey.get(listenerKey(sessionId, path)) ?? 0
}

export function setPreviewScroll(sessionId: string, path: string, scrollTop: number): void {
  previewScrollByKey.set(listenerKey(sessionId, path), scrollTop)
}

function isExpanded(sessionId: string, key: string): boolean {
  return expandedBySession.get(sessionId)?.has(key) ?? false
}

function toggleExpanded(sessionId: string, key: string): void {
  let set = expandedBySession.get(sessionId)
  if (!set) {
    set = new Set()
    expandedBySession.set(sessionId, set)
  }
  if (set.has(key)) set.delete(key)
  else set.add(key)
  notify(sessionId, key)
}

const NOOP_UNSUB = (): void => {}

/** Per-session disclosure toggle that survives session switches and remounts without waking siblings. */
export function useDisclosureState(
  sessionId: string | undefined,
  key: string
): [boolean, () => void] {
  const [localOpen, setLocalOpen] = useState(false)
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (!sessionId) return NOOP_UNSUB
      const lk = listenerKey(sessionId, key)
      let set = listeners.get(lk)
      if (!set) {
        set = new Set()
        listeners.set(lk, set)
      }
      set.add(onStoreChange)
      return () => {
        set?.delete(onStoreChange)
        if (set && set.size === 0) listeners.delete(lk)
      }
    },
    [sessionId, key]
  )
  const getSnapshot = useCallback(
    () => (sessionId ? isExpanded(sessionId, key) : false),
    [sessionId, key]
  )
  const storedOpen = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  const toggle = useCallback(() => {
    if (sessionId) toggleExpanded(sessionId, key)
    else setLocalOpen((prev) => !prev)
  }, [sessionId, key])
  return [sessionId ? storedOpen : localOpen, toggle]
}

function toggleViewed(sessionId: string, path: string): void {
  const prev = viewedBySession.get(sessionId)
  const next = new Set(prev)
  if (next.has(path)) next.delete(path)
  else next.add(path)
  if (next.size === 0) viewedBySession.delete(sessionId)
  else viewedBySession.set(sessionId, next)
  notify(sessionId, 'diff-viewed')
}

/** Per-session in-memory set of diff file paths marked as viewed. */
export function useViewedFiles(sessionId: string): [ReadonlySet<string>, (path: string) => void] {
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      const lk = listenerKey(sessionId, 'diff-viewed')
      let set = listeners.get(lk)
      if (!set) {
        set = new Set()
        listeners.set(lk, set)
      }
      set.add(onStoreChange)
      return () => {
        set?.delete(onStoreChange)
        if (set && set.size === 0) listeners.delete(lk)
      }
    },
    [sessionId]
  )
  const getSnapshot = useCallback(() => viewedBySession.get(sessionId) ?? EMPTY_SET, [sessionId])
  const viewed = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  const toggle = useCallback((path: string) => toggleViewed(sessionId, path), [sessionId])
  return [viewed, toggle]
}

export function resetSessionContinuity(): void {
  scrollStates.clear()
  expandedBySession.clear()
  viewedBySession.clear()
  diffScrollBySession.clear()
  diffOverridesBySession.clear()
  previewScrollByKey.clear()
  listeners.clear()
}
