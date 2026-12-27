// Unsent composer text and attachment drafts per session, kept in localStorage so they survive switching sessions.
import type { Attachment } from '../../shared/types'

const draftKey = (sessionId: string): string => `draft.${sessionId}`
const attachmentsKey = (sessionId: string): string => `draft.attachments.${sessionId}`

function isAttachment(v: unknown): v is Attachment {
  if (!v || typeof v !== 'object') return false
  const item = v as Record<string, unknown>
  if (typeof item.path !== 'string' || typeof item.name !== 'string') return false
  if (item.kind === 'file') return true
  return (item.kind === 'image' || item.kind === 'audio') && typeof item.mimeType === 'string'
}

export const DRAFT_CHANGE_EVENT = 'agy:draft-change'

function emitDraftChange(sessionId: string): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(DRAFT_CHANGE_EVENT, { detail: { sessionId } }))
}

export function readDraft(sessionId: string): string {
  try {
    return localStorage.getItem(draftKey(sessionId)) ?? ''
  } catch {
    return ''
  }
}

export function writeDraft(sessionId: string, text: string): void {
  try {
    const prev = localStorage.getItem(draftKey(sessionId)) ?? ''
    if (text) localStorage.setItem(draftKey(sessionId), text)
    else localStorage.removeItem(draftKey(sessionId))
    if (Boolean(prev.trim()) !== Boolean(text.trim())) emitDraftChange(sessionId)
  } catch {
    /* storage unavailable: the draft just isn't kept */
  }
}

export function readDraftAttachments(sessionId: string): Attachment[] {
  try {
    const raw = localStorage.getItem(attachmentsKey(sessionId))
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter(isAttachment) : []
  } catch {
    return []
  }
}

export function writeDraftAttachments(sessionId: string, attachments: Attachment[]): void {
  try {
    const prevHas = readDraftAttachments(sessionId).length > 0
    if (attachments.length > 0)
      localStorage.setItem(attachmentsKey(sessionId), JSON.stringify(attachments))
    else localStorage.removeItem(attachmentsKey(sessionId))
    if (prevHas !== attachments.length > 0) emitDraftChange(sessionId)
  } catch {
    /* storage unavailable: the draft just isn't kept */
  }
}

export function hasDraft(sessionId: string): boolean {
  return readDraft(sessionId).trim().length > 0 || readDraftAttachments(sessionId).length > 0
}
