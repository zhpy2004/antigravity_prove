import { useSyncExternalStore } from 'react'
import type { PromptBlock } from '../../../shared/prompt-blocks'

// Text references that plugins attach to a session's next message (shown as chips in the
// composer, sent as tagged blocks in front of it). Kept in memory only: not part of the draft,
// so a restart drops them. Arrays are replaced, never mutated, so snapshots stay stable.
/** A block plus the size its chip shows: `chars` when the plugin gave a valid one, else the text length. */
export interface Reference extends PromptBlock {
  appViewId?: string
  chars?: number
}

const store = new Map<string, Reference[]>()
const listeners = new Set<() => void>()
const NONE: Reference[] = []

function emit(): void {
  for (const l of [...listeners]) l()
}
function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}
function put(sessionId: string, next: Reference[]): void {
  if (next.length === 0) store.delete(sessionId)
  else store.set(sessionId, next)
  emit()
}

export function getReferences(sessionId: string): Reference[] {
  return store.get(sessionId) ?? NONE
}

export function addReference(sessionId: string, ref: Reference): void {
  const next: Reference = { tag: ref.tag, label: ref.label, text: ref.text }
  const { chars } = ref
  if (typeof chars === 'number' && Number.isInteger(chars) && chars >= 0) next.chars = chars
  put(sessionId, [...getReferences(sessionId), next])
}

/** Replace only this app view's context. A send in progress may still hold the previous object. */
export function replaceAppReference(
  sessionId: string,
  id: string,
  label: string,
  text: string
): void {
  const next = getReferences(sessionId).filter((r) => r.appViewId !== id)
  if (text) next.push({ tag: 'mcp-app-context', label, text, appViewId: id })
  put(sessionId, next)
}

/** How many characters a reference chip shows. */
export function referenceChars(ref: Reference): number {
  return ref.chars ?? ref.text.length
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
export function dropReferences(sessionId: string, sent: readonly Reference[]): void {
  const drop = new Set(sent)
  const cur = getReferences(sessionId)
  const next = cur.filter((r) => !drop.has(r))
  if (next.length !== cur.length) put(sessionId, next)
}

export function clearReferences(sessionId: string): void {
  if (store.has(sessionId)) put(sessionId, [])
}

export function useReferences(sessionId: string): Reference[] {
  return useSyncExternalStore(
    subscribe,
    () => getReferences(sessionId),
    () => NONE
  )
}
