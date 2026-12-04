import { useSyncExternalStore } from 'react'
import type { PromptBlock } from '../../../shared/prompt-blocks'

// Text references that plugins attach to a session's next message (shown as chips in the
// composer, sent as tagged blocks in front of it). Kept in memory only: not part of the draft,
// so a restart drops them. Arrays are replaced, never mutated, so snapshots stay stable.
const store = new Map<string, PromptBlock[]>()
const listeners = new Set<() => void>()
const NONE: PromptBlock[] = []

function emit(): void {
  for (const l of [...listeners]) l()
}
function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}
function put(sessionId: string, next: PromptBlock[]): void {
  if (next.length === 0) store.delete(sessionId)
  else store.set(sessionId, next)
  emit()
}

export function getReferences(sessionId: string): PromptBlock[] {
  return store.get(sessionId) ?? NONE
}

export function addReference(sessionId: string, ref: PromptBlock): void {
  put(sessionId, [...getReferences(sessionId), { tag: ref.tag, label: ref.label, text: ref.text }])
}

export function removeReference(sessionId: string, index: number): void {
  const cur = getReferences(sessionId)
  if (index < 0 || index >= cur.length) return
  put(
    sessionId,
    cur.filter((_, i) => i !== index)
  )
}

/** Drop these references (after they were sent); ones added meanwhile stay. */
export function dropReferences(sessionId: string, sent: readonly PromptBlock[]): void {
  const drop = new Set(sent)
  const cur = getReferences(sessionId)
  const next = cur.filter((r) => !drop.has(r))
  if (next.length !== cur.length) put(sessionId, next)
}

export function clearReferences(sessionId: string): void {
  if (store.has(sessionId)) put(sessionId, [])
}

export function useReferences(sessionId: string): PromptBlock[] {
  return useSyncExternalStore(
    subscribe,
    () => getReferences(sessionId),
    () => NONE
  )
}
