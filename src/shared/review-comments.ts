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

const FILE_OPEN = /<file path="([^"]*)">\n/y
const COMMENT_RE =
  /<comment lines="(\d+)(?:-(\d+))?" side="(new|old)" kind="(addition|deletion|context)">\n<code>\n([\s\S]*?)\n<\/code>\n([\s\S]*?)\n<\/comment>\n/y

export function splitReviewComments(
  text: string
): { comments: ParsedComment[]; rest: string } | null {
  const src = (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).replace(/\r\n/g, '\n')
  const head = `${OPEN}\n`
  if (!src.startsWith(head)) return null
  const closeAt = src.indexOf(CLOSE, head.length)
  if (closeAt < 0) return null
  const inner = src.slice(head.length, closeAt)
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
      if (inner.startsWith('</file>\n', pos)) {
        pos += '</file>\n'.length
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
  const rest = src.slice(closeAt + CLOSE.length).replace(/^\n+/, '')
  return { comments, rest }
}

interface SideLine {
  no: number
  text: string
}

function sideLines(file: DiffFile, side: 'new' | 'old'): SideLine[] {
  const out: SideLine[] = []
  for (const h of file.hunks) {
    for (const l of h.lines) {
      const no = side === 'new' ? l.newNo : l.oldNo
      if (no !== undefined) out.push({ no, text: l.text })
    }
  }
  return out
}

export function reanchor(c: ReviewComment, files: DiffFile[]): ReviewComment {
  const { outdated: _drop, ...base } = c
  void _drop
  const file = files.find((f) => f.path === c.path)
  if (!file) return { ...base, outdated: true }
  const lines = sideLines(file, c.side)
  const snippet = c.code.split('\n')
  const span = c.endLine - c.startLine
  let best: number | null = null
  for (let i = 0; i + snippet.length <= lines.length; i++) {
    const start = lines[i].no
    if (Math.abs(start - c.startLine) > REANCHOR_WINDOW) continue
    let ok = true
    for (let j = 0; j < snippet.length; j++) {
      const l = lines[i + j]
      if (l.text !== snippet[j] || l.no !== start + j) {
        ok = false
        break
      }
    }
    if (!ok) continue
    if (best === null || Math.abs(start - c.startLine) < Math.abs(best - c.startLine)) best = start
  }
  if (best === null) return { ...base, outdated: true }
  return { ...base, startLine: best, endLine: best + span }
}

/**
 * `from` / `to` are lines of `file` (either order). Lines are taken in display
 * order across hunks. Side/kind/code follow the lines that exist on the chosen
 * side: 'old' only when every selected line is a deletion, otherwise 'new'.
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
  const onSide = picked.filter((l) => (side === 'new' ? l.newNo : l.oldNo) !== undefined)
  const no = (l: DiffLine): number => (side === 'new' ? l.newNo : l.oldNo) as number
  const first = onSide[0]
  const kind = first.kind === 'add' ? 'addition' : first.kind === 'del' ? 'deletion' : 'context'
  return {
    startLine: no(first),
    endLine: no(onSide[onSide.length - 1]),
    side,
    kind,
    code: onSide.map((l) => l.text).join('\n')
  }
}
