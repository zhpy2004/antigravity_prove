import { useSyncExternalStore } from 'react'
import type { Reply } from '../../shared/reply-blocks'

// Replies to selected text of agent replies, waiting in a session's composer as cards until the
// next message takes them along. In memory only (a restart drops them, like plugin references).
// Arrays are replaced, never mutated, so snapshots stay stable.

export interface PendingReply extends Reply {
  id: string
}

const store = new Map<string, PendingReply[]>()
const listeners = new Set<() => void>()
const NONE: PendingReply[] = []
let seq = 0

function emit(): void {
  for (const l of [...listeners]) l()
}
function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}
function put(sessionId: string, next: PendingReply[]): void {
  if (next.length === 0) store.delete(sessionId)
  else store.set(sessionId, next)
  emit()
}

export function getReplies(sessionId: string): PendingReply[] {
  return store.get(sessionId) ?? NONE
}

export function addReply(sessionId: string, reply: Reply): void {
  const id = `reply-${++seq}`
  put(sessionId, [...getReplies(sessionId), { id, quote: reply.quote, text: reply.text }])
}

export function updateReply(sessionId: string, id: string, text: string): void {
  put(
    sessionId,
    getReplies(sessionId).map((r) => (r.id === id ? { ...r, text } : r))
  )
}

export function removeReply(sessionId: string, id: string): void {
  put(
    sessionId,
    getReplies(sessionId).filter((r) => r.id !== id)
  )
}

/** Drop these replies (after they were sent); ones added meanwhile stay. */
export function dropReplies(sessionId: string, sent: readonly PendingReply[]): void {
  const ids = new Set(sent.map((r) => r.id))
  const cur = getReplies(sessionId)
  const next = cur.filter((r) => !ids.has(r.id))
  if (next.length !== cur.length) put(sessionId, next)
}

export function clearReplies(sessionId: string): void {
  if (store.has(sessionId)) put(sessionId, [])
}

export function useReplies(sessionId: string): PendingReply[] {
  return useSyncExternalStore(
    subscribe,
    () => getReplies(sessionId),
    () => NONE
  )
}

/** The composer listens for this to take the focus back after a reply was added. */
export const REPLY_ADDED_EVENT = 'agy:reply-added'
