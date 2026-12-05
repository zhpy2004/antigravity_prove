// Replies to selected text of an agent reply ("回复" on a selection): sent in front of the user's
// message, and recognised again when the message is shown, live or replayed by `session/load`.
// Same escaping as `<review-comments>` and plugin blocks, so the text inside can't close a tag.

export interface Reply {
  /** The selected text of the agent's reply. */
  quote: string
  /** What the user wrote about it. */
  text: string
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
function unesc(s: string): string {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
}

export function serializeReplies(replies: Reply[]): string {
  return replies
    .map((r) => `<reply>\n<quote>\n${esc(r.quote)}\n</quote>\n${esc(r.text)}\n</reply>`)
    .join('\n\n')
}

/** The replies first, a blank line, then the message; with no replies the message as is. */
export function withReplies(replies: Reply[], text: string): string {
  if (replies.length === 0) return text
  return `${serializeReplies(replies)}\n\n${text}`
}

const BLOCK = /^<reply>\n<quote>\n([\s\S]*?)\n<\/quote>\n([\s\S]*?)\n<\/reply>(?:[ \t]*\n)*/

/** Reads the replies at the very start of `text`; null when it does not start with one. */
export function splitReplies(text: string): { replies: Reply[]; rest: string } | null {
  let rest = (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).replace(/\r\n/g, '\n')
  const replies: Reply[] = []
  for (let m = BLOCK.exec(rest); m; m = BLOCK.exec(rest)) {
    replies.push({ quote: unesc(m[1]), text: unesc(m[2]) })
    rest = rest.slice(m[0].length)
  }
  return replies.length ? { replies, rest } : null
}
