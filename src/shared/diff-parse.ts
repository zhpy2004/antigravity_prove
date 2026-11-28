import type { DiffFile, DiffHunk, DiffLine, FileStatus } from './git-types'

const SIMPLE_ESCAPES: Record<string, number> = {
  a: 7,
  b: 8,
  t: 9,
  n: 10,
  v: 11,
  f: 12,
  r: 13,
  '"': 34,
  '\\': 92
}

/** Decode a git C-style quoted path body (without the surrounding quotes). */
function unquoteBody(body: string): string {
  const bytes: number[] = []
  const enc = new TextEncoder()
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]
    if (ch !== '\\' || i === body.length - 1) {
      bytes.push(...enc.encode(String.fromCodePoint(body.codePointAt(i) as number)))
      if (body.codePointAt(i)! > 0xffff) i++
      continue
    }
    const next = body[i + 1]
    const oct = /^[0-7]{1,3}/.exec(body.slice(i + 1))
    if (oct) {
      bytes.push(parseInt(oct[0], 8) & 0xff)
      i += oct[0].length
    } else if (next in SIMPLE_ESCAPES) {
      bytes.push(SIMPLE_ESCAPES[next])
      i++
    } else {
      bytes.push(...enc.encode(next))
      i++
    }
  }
  return new TextDecoder('utf-8').decode(new Uint8Array(bytes))
}

/** Read one possibly quoted path from the start of `s`; returns it and the remainder. */
function readPath(s: string): { path: string; rest: string } {
  if (s.startsWith('"')) {
    let i = 1
    while (i < s.length && s[i] !== '"') i += s[i] === '\\' ? 2 : 1
    return { path: unquoteBody(s.slice(1, i)), rest: s.slice(i + 1) }
  }
  return { path: s, rest: '' }
}

const stripPrefix = (p: string): string => (/^[ab]\//.test(p) ? p.slice(2) : p)

/** Path from a `--- ` / `+++ ` line body; null for /dev/null. */
function markerPath(body: string): string | null {
  const raw = body.replace(/\t.*$/, '')
  const p = readPath(raw).path
  return p === '/dev/null' ? null : stripPrefix(p)
}

/** Path from the `diff --git` line; only reliable when old and new path are equal. */
function gitLinePath(rest: string): string {
  if (rest.startsWith('"')) return stripPrefix(readPath(rest).path)
  for (let idx = rest.indexOf(' b/'); idx !== -1; idx = rest.indexOf(' b/', idx + 1)) {
    const left = rest.slice(0, idx)
    const right = rest.slice(idx + 1)
    if (left.startsWith('a/') && left.slice(2) === right.slice(2)) return right.slice(2)
  }
  const idx = rest.indexOf(' b/')
  return idx === -1 ? stripPrefix(rest) : rest.slice(idx + 3)
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/

function parseSection(section: string): DiffFile {
  const patchBytes = new TextEncoder().encode(section).length
  const rows = section.split('\n')
  if (rows[rows.length - 1] === '') rows.pop()
  const clean = (r: string): string => (r.endsWith('\r') ? r.slice(0, -1) : r)

  let status: FileStatus = 'M'
  let binary = false
  let submodule = false
  let oldPath: string | undefined
  let newPath: string | undefined
  let minusPath: string | null | undefined
  let plusPath: string | null | undefined
  const gitLine = clean(rows[0]).slice('diff --git '.length)

  let i = 1
  for (; i < rows.length && !rows[i].startsWith('@@'); i++) {
    const row = clean(rows[i])
    if (row.startsWith('new file mode')) status = 'A'
    else if (row.startsWith('deleted file mode')) status = 'D'
    else if (row.startsWith('rename from ')) {
      status = 'R'
      oldPath = readPath(row.slice('rename from '.length)).path
    } else if (row.startsWith('rename to ')) newPath = readPath(row.slice('rename to '.length)).path
    else if (row.startsWith('--- ')) minusPath = markerPath(row.slice(4))
    else if (row.startsWith('+++ ')) plusPath = markerPath(row.slice(4))
    else if (row.startsWith('Binary files ') || row.startsWith('GIT binary patch')) binary = true
    else if (/^(index \S+ |(new file|deleted file|old|new) mode )160000\b/.test(row)) {
      submodule = true
    }
  }

  const hunks: DiffHunk[] = []
  let additions = 0
  let deletions = 0
  let hunk: DiffHunk | null = null
  let oldNo = 0
  let newNo = 0
  for (; i < rows.length; i++) {
    const row = clean(rows[i])
    const m = HUNK.exec(row)
    if (m) {
      hunk = {
        header: row,
        oldStart: Number(m[1]),
        oldLines: m[2] === undefined ? 1 : Number(m[2]),
        newStart: Number(m[3]),
        newLines: m[4] === undefined ? 1 : Number(m[4]),
        lines: []
      }
      hunks.push(hunk)
      oldNo = hunk.oldStart
      newNo = hunk.newStart
      continue
    }
    if (!hunk) continue
    const tag = row[0]
    const text = row.slice(1)
    let line: DiffLine | null = null
    if (tag === '+') {
      line = { kind: 'add', text, newNo: newNo++ }
      additions++
    } else if (tag === '-') {
      line = { kind: 'del', text, oldNo: oldNo++ }
      deletions++
    } else if (tag === ' ' || tag === undefined) {
      line = { kind: 'ctx', text, oldNo: oldNo++, newNo: newNo++ }
    } else if (tag === '\\') {
      const prev = hunk.lines[hunk.lines.length - 1]
      if (prev) prev.noNewline = true
    }
    if (line) hunk.lines.push(line)
  }

  if (rows.slice(1).some((r) => /^[-+]Subproject commit /.test(r))) submodule = true

  let path: string
  if (status === 'R' && newPath !== undefined) path = newPath
  else if (plusPath) path = plusPath
  else if (minusPath) path = minusPath
  else path = gitLinePath(gitLine)
  if (status === 'M' && minusPath === null) status = 'A'
  else if (status === 'M' && plusPath === null) status = 'D'

  const file: DiffFile = {
    path,
    status,
    binary,
    submodule,
    hunks,
    additions,
    deletions,
    patchBytes
  }
  if (status === 'R' && oldPath !== undefined) file.oldPath = oldPath
  return file
}

/** Parse the output of `git diff` (unified format) into files, hunks and numbered lines. */
export function parseUnifiedDiff(patch: string): DiffFile[] {
  if (!patch) return []
  return patch
    .split(/^(?=diff --git )/m)
    .filter((s) => s.startsWith('diff --git '))
    .map(parseSection)
}
