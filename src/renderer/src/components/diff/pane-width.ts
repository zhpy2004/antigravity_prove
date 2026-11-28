export const PANE_MIN = 420
/** The chat keeps at least this much room next to the pane. */
export const CHAT_MIN = 480

/** The pane width, kept between its own minimum and what leaves the chat its minimum. */
export function clampPaneWidth(w: number, maxW: number): number {
  return Math.round(Math.max(PANE_MIN, Math.min(maxW, w)))
}
