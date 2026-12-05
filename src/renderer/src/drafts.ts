// Unsent composer text per session, kept in localStorage so it survives switching sessions.

const draftKey = (sessionId: string): string => `draft.${sessionId}`
export function readDraft(sessionId: string): string {
  try {
    return localStorage.getItem(draftKey(sessionId)) ?? ''
  } catch {
    return ''
  }
}
export function writeDraft(sessionId: string, text: string): void {
  try {
    if (text) localStorage.setItem(draftKey(sessionId), text)
    else localStorage.removeItem(draftKey(sessionId))
  } catch {
    /* storage unavailable: the draft just isn't kept */
  }
}
