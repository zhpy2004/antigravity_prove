import { useState } from 'react'

export interface SlashCommand {
  name: string
  description: string
}

/**
 * Slash-command menu state for a text box: open while the text is "/" plus a word (no space
 * yet), filtered by that word, names starting with it first. Esc dismisses it for the current
 * text only.
 */
export function useSlash(
  text: string,
  commands: SlashCommand[]
): {
  open: boolean
  items: SlashCommand[]
  index: number
  move(delta: number): void
  close(): void
} {
  const [sel, setSel] = useState({ q: '', i: 0 })
  const [dismissed, setDismissed] = useState<string | null>(null)
  const m = /^\/(\S*)$/.exec(text)
  const q = m ? m[1].toLowerCase() : null
  const items =
    q === null || text === dismissed
      ? []
      : commands
          .filter((c) => c.name.toLowerCase().includes(q))
          .sort(
            (a, b) =>
              Number(!a.name.toLowerCase().startsWith(q)) -
              Number(!b.name.toLowerCase().startsWith(q))
          )
  const index = sel.q === q ? Math.min(sel.i, Math.max(0, items.length - 1)) : 0
  return {
    open: items.length > 0,
    items,
    index,
    move: (delta) =>
      setSel({ q: q ?? '', i: (index + delta + items.length) % Math.max(1, items.length) }),
    close: () => setDismissed(text)
  }
}
