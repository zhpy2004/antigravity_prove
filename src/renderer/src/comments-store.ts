import { useCallback, useMemo, useSyncExternalStore } from 'react'
import type { DiffFile, ReviewComment } from '../../shared/git-types'
import { reanchor } from '../../shared/review-comments'
import type { Translate } from './i18n'

// Pending review comments per session. Module-level, so switching sessions keeps them;
// a restart loses them. Arrays are replaced (never mutated) so snapshots are stable.
const store = new Map<string, ReviewComment[]>()
const listeners = new Set<() => void>()
const NONE: ReviewComment[] = []

/** One file's comments: those that still match the diff, and the outdated ones. */
export interface FileComments {
  live: ReviewComment[]
  outdated: ReviewComment[]
}
const NO_FILES = new Map<string, FileComments>()
// Per session, grouped by file. A file whose comments did not change keeps its arrays,
// so the (memoized) diff lines of that file are not redrawn when another file's comment changes.
const grouped = new Map<string, Map<string, FileComments>>()

const sameList = (a: ReviewComment[], b: ReviewComment[]): boolean =>
  a.length === b.length && a.every((c, i) => c === b[i])

function regroup(sessionId: string, comments: ReviewComment[]): void {
  const next = new Map<string, FileComments>()
  for (const c of comments) {
    let g = next.get(c.path)
    if (!g) next.set(c.path, (g = { live: [], outdated: [] }))
    ;(c.outdated ? g.outdated : g.live).push(c)
  }
  const prev = grouped.get(sessionId)
  for (const [path, g] of next) {
    const p = prev?.get(path)
    if (p && sameList(p.live, g.live)) g.live = p.live
    if (p && sameList(p.outdated, g.outdated)) g.outdated = p.outdated
  }
  if (next.size === 0) grouped.delete(sessionId)
  else grouped.set(sessionId, next)
}

export function rangeLabel(t: Translate, startLine: number, endLine: number): string {
  return endLine > startLine
    ? t('commentLines', { a: startLine, b: endLine })
    : t('commentLine', { n: startLine })
}
let counter = 0

function newId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `c${++counter}`
}
function emit(): void {
  for (const l of [...listeners]) l()
}
function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}
function put(sessionId: string, next: ReviewComment[]): void {
  if (next.length === 0) store.delete(sessionId)
  else store.set(sessionId, next)
  regroup(sessionId, next)
  emit()
}

export function getComments(sessionId: string): ReviewComment[] {
  return store.get(sessionId) ?? NONE
}

/** Drop these comments (after they were sent); ones added meanwhile stay. */
export function removeComments(sessionId: string, ids: Iterable<string>): void {
  const drop = new Set(ids)
  const cur = getComments(sessionId)
  const next = cur.filter((c) => !drop.has(c.id))
  if (next.length !== cur.length) put(sessionId, next)
}

/** Ask the session's composer to send its message now, with the pending comments. */
export function requestSubmitComments(sessionId: string): void {
  window.dispatchEvent(new CustomEvent('agy:submit-comments', { detail: { sessionId } }))
}

/** Ask the app to open the diff pane. */
export function requestOpenDiff(): void {
  window.dispatchEvent(new CustomEvent('agy:open-diff'))
}

export interface CommentActions {
  add(c: Omit<ReviewComment, 'id'>): void
  update(id: string, body: string): void
  remove(id: string): void
  clear(): void
  reanchorAll(files: DiffFile[]): void
}

export function useComments(sessionId: string): {
  comments: ReviewComment[]
  byPath: Map<string, FileComments>
} & CommentActions {
  const comments = useSyncExternalStore(
    subscribe,
    () => getComments(sessionId),
    () => NONE
  )
  const byPath = grouped.get(sessionId) ?? NO_FILES
  const add = useCallback(
    (c: Omit<ReviewComment, 'id'>): void =>
      put(sessionId, [...getComments(sessionId), { ...c, id: newId() }]),
    [sessionId]
  )
  const update = useCallback(
    (id: string, body: string): void =>
      put(
        sessionId,
        getComments(sessionId).map((c) => (c.id === id ? { ...c, body } : c))
      ),
    [sessionId]
  )
  const remove = useCallback((id: string): void => removeComments(sessionId, [id]), [sessionId])
  const clear = useCallback((): void => {
    if (store.has(sessionId)) put(sessionId, [])
  }, [sessionId])
  const reanchorAll = useCallback(
    (files: DiffFile[]): void => {
      const cur = getComments(sessionId)
      let changed = false
      const next = cur.map((c) => {
        const r = reanchor(c, files)
        if (r.startLine === c.startLine && r.endLine === c.endLine && !!r.outdated === !!c.outdated)
          return c
        changed = true
        return r
      })
      if (changed) put(sessionId, next)
    },
    [sessionId]
  )
  return useMemo(
    () => ({ comments, byPath, add, update, remove, clear, reanchorAll }),
    [comments, byPath, add, update, remove, clear, reanchorAll]
  )
}
