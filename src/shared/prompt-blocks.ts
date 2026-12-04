// Tagged text blocks that plugins put in front of a user message (a "reference"), and that the
// chat recognises again when the message is shown, live or replayed by `session/load`.
// Same idea and escaping as `<review-comments>` (review-comments.ts).

export interface PromptBlock {
  tag: string
  label: string
  text: string
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
function escAttr(s: string): string {
  return esc(s).replace(/"/g, '&quot;')
}
function unesc(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
}

export function serializeBlocks(blocks: PromptBlock[]): string {
  return blocks
    .map((b) => `<${b.tag} label="${escAttr(b.label)}">\n${esc(b.text)}\n</${b.tag}>`)
    .join('\n\n')
}

/** The blocks first, a blank line, then the message; with no blocks the message as is. */
export function withBlocks(blocks: PromptBlock[], text: string): string {
  if (blocks.length === 0) return text
  return `${serializeBlocks(blocks)}\n\n${text}`
}

// Tag lines may carry trailing spaces/tabs (as in review-comments.ts).
const OPEN_RE = /<([a-z][a-z0-9-]*) label="([^"]*)">[ \t]*\n/y
const BLANK_LINES = /(?:[ \t]*\n)*/y

/**
 * Reads the blocks with one of `tags` at the very start of `text` (one after another, blank lines
 * between them). Returns null when the text does not start with such a block or a block is not
 * closed; a later block with another tag ends the run and stays in `rest`.
 */
export function splitBlocks(
  text: string,
  tags: ReadonlySet<string>
): { blocks: PromptBlock[]; rest: string } | null {
  const src = (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).replace(/\r\n/g, '\n')
  const blocks: PromptBlock[] = []
  let pos = 0
  for (;;) {
    OPEN_RE.lastIndex = pos
    const open = OPEN_RE.exec(src)
    if (!open || !tags.has(open[1])) break
    const tag = open[1]
    const start = OPEN_RE.lastIndex
    // Text inside is escaped, so the first closing tag on its own line ends the block. The text
    // is followed by one newline (an empty text: the newline right after the opening line).
    const close = new RegExp(`\\n</${tag}>[ \\t]*(?:\\n|$)`, 'g')
    close.lastIndex = start - 1
    const m = close.exec(src)
    if (!m) return null
    const body = src.slice(start, Math.max(start, m.index))
    blocks.push({ tag, label: unesc(open[2]), text: unesc(body) })
    pos = m.index + m[0].length
    BLANK_LINES.lastIndex = pos
    BLANK_LINES.exec(src)
    pos = BLANK_LINES.lastIndex
  }
  if (blocks.length === 0) return null
  return { blocks, rest: src.slice(pos) }
}
