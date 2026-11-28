import type { DiffFile, DiffLine, ReviewComment } from './git-types'

type ParsedComment = Omit<ReviewComment, 'id'>

const OPEN = '<review-comments>'
const CLOSE = '</review-comments>'
/** Max distance (lines) a snippet may drift before a comment is called outdated. */
const REANCHOR_WINDOW = 20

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

export function serializeComments(comments: ReviewComment[]): string {
  if (comments.length === 0) return ''
  const groups = new Map<string, ReviewComment[]>()
  for (const c of comments) {
    const g = groups.get(c.path)
    if (g) g.push(c)
    else groups.set(c.path, [c])
  }
  const out: string[] = [OPEN]
  for (const [path, list] of groups) {
    out.push(`<file path="${escAttr(path)}">`)
    const sorted = [...list].sort((a, b) => a.startLine - b.startLine)
    for (const c of sorted) {
      const lines = c.endLine > c.startLine ? `${c.startLine}-${c.endLine}` : `${c.startLine}`
      out.push(`<comment lines="${lines}" side="${c.side}" kind="${c.kind}">`)
      out.push('<code>')
      out.push(esc(c.code))
      out.push('</code>')
      out.push(esc(c.body))
      out.push('</comment>')
    }
    out.push('</file>')
  }
  out.push(CLOSE)
  return out.join('\n')
}

export function withComments(comments: ReviewComment[], text: string): string {
  if (comments.length === 0) return text
  return `${serializeComments(comments)}\n\n${text}`
}

// Tag lines may carry trailing spaces/tabs (the agent's echo can add them).
const HEAD_RE = /^<review-comments>[ \t]*\n/
const FILE_OPEN = /<file path="([^"]*)">[ \t]*\n/y
const FILE_CLOSE = /<\/file>[ \t]*\n/y
const COMMENT_RE =
  /<comment lines="(\d+)(?:-(\d+))?" side="(new|old)" kind="(addition|deletion|context)">[ \t]*\n<code>[ \t]*\n([\s\S]*?)\n<\/code>[ \t]*\n([\s\S]*?)\n<\/comment>[ \t]*\n/y

export function splitReviewComments(
  text: string
): { comments: ParsedComment[]; rest: string } | null {
  const src = (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).replace(/\r\n/g, '\n')
  const head = HEAD_RE.exec(src)
  if (!head) return null
  const closeAt = src.indexOf(CLOSE, head[0].length)
  if (closeAt < 0) return null
  const inner = src.slice(head[0].length, closeAt)
  if (inner !== '' && !inner.endsWith('\n')) return null

  const comments: ParsedComment[] = []
  let pos = 0
  while (pos < inner.length) {
    FILE_OPEN.lastIndex = pos
    const f = FILE_OPEN.exec(inner)
    if (!f) return null
    const path = unesc(f[1])
    pos = FILE_OPEN.lastIndex
    for (;;) {
      FILE_CLOSE.lastIndex = pos
      if (FILE_CLOSE.test(inner)) {
        pos = FILE_CLOSE.lastIndex
        break
      }
      COMMENT_RE.lastIndex = pos
      const m = COMMENT_RE.exec(inner)
      if (!m) return null
      const startLine = Number(m[1])
      const endLine = m[2] === undefined ? startLine : Number(m[2])
      comments.push({
        path,
        startLine,
        endLine,
        side: m[3] as ParsedComment['side'],
        kind: m[4] as ParsedComment['kind'],
        code: unesc(m[5]),
        body: unesc(m[6])
      })
      pos = COMMENT_RE.lastIndex
    }
  }
  const rest = src.slice(closeAt + CLOSE.length).replace(/^(?:[ \t]*\n)+/, '')
  return { comments, rest }
}

const sideNo = (l: DiffLine, side: 'new' | 'old'): number | undefined =>
  side === 'new' ? l.newNo : l.oldNo

export function reanchor(c: ReviewComment, files: DiffFile[]): ReviewComment {
  const { outdated: _drop, ...base } = c
  void _drop
  const file = files.find((f) => f.path === c.path)
  if (!file) return { ...base, outdated: true }
  const all = file.hunks.flatMap((h) => h.lines)
  const snippet = c.code.split('\n')
  let best: { start: number; end: number } | null = null
  for (let i = 0; i + snippet.length <= all.length; i++) {
    if (!snippet.every((t, j) => all[i + j].text === t)) continue
    const nos = all
      .slice(i, i + snippet.length)
      .map((l) => sideNo(l, c.side))
      .filter((n): n is number => n !== undefined)
    if (nos.length === 0) continue
    const start = nos[0]
    if (Math.abs(start - c.startLine) > REANCHOR_WINDOW) continue
    if (best === null || Math.abs(start - c.startLine) < Math.abs(best.start - c.startLine)) {
      best = { start, end: nos[nos.length - 1] }
    }
  }
  if (best === null) return { ...base, outdated: true }
  return { ...base, startLine: best.start, endLine: best.end }
}

/**
 * `from` / `to` are lines of `file` (either order). Lines are taken in display
 * order across hunks. Side is 'old' only when every selected line is a
 * deletion, otherwise 'new'; line numbers come from the first/last selected
 * line that exists on that side; kind is the first selected line's kind; code
 * is every selected line's text (deletions included).
 */
export function lineSelection(
  file: DiffFile,
  from: DiffLine,
  to: DiffLine
): Pick<ReviewComment, 'startLine' | 'endLine' | 'side' | 'kind' | 'code'> {
  const all = file.hunks.flatMap((h) => h.lines)
  const a = all.indexOf(from)
  const b = all.indexOf(to)
  if (a < 0 || b < 0) throw new Error('lineSelection: line does not belong to file')
  const picked = all.slice(Math.min(a, b), Math.max(a, b) + 1)
  const side: 'new' | 'old' = picked.every((l) => l.kind === 'del') ? 'old' : 'new'
  const nos = picked.map((l) => sideNo(l, side)).filter((n): n is number => n !== undefined)
  const first = picked[0]
  const kind = first.kind === 'add' ? 'addition' : first.kind === 'del' ? 'deletion' : 'context'
  return {
    startLine: nos[0],
    endLine: nos[nos.length - 1],
    side,
    kind,
    code: picked.map((l) => l.text).join('\n')
  }
}
