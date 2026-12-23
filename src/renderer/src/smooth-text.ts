/**
 * Streaming updates are now coalesced per animation frame in the session store and split into
 * immutable completed Markdown blocks, so returning full text directly avoids 60 Hz full-document
 * re-parsing while preserving instant full-text display when idle or under reduced motion.
 */
export function useSmoothText(text: string, live?: boolean): string {
  void live
  return text
}
