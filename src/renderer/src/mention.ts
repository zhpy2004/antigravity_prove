import { useEffect, useState } from 'react'
import type { AgyApi } from '../../shared/ipc-contract'
import type { Attachment } from '../../shared/types'

const DEBOUNCE_MS = 150
const ABS_PATH_RE = /^(?:[A-Za-z]:[\\/]|\/)/

/** "C:\w" + "src/a.ts" → "C:\w\src\a.ts" (the folder's own separator); keeps absolute paths as-is. */
export function absolute(cwd: string, rel: string): string {
  const sep = cwd.includes('\\') ? '\\' : '/'
  if (ABS_PATH_RE.test(rel)) {
    return /^[A-Za-z]:[\\/]/.test(rel) ? rel.replace(/[\\/]/g, '\\') : rel
  }
  return cwd.replace(/[\\/]+$/, '') + sep + rel.split('/').join(sep)
}

/** The path as `@` writes it: relative to `cwd` with `/` when inside it, else as given. */
export function mentionPath(cwd: string | undefined, abs: string): string {
  if (!cwd) return abs
  const root = cwd.replace(/[\\/]+$/, '').replace(/\\/g, '/')
  const p = abs.replace(/\\/g, '/')
  const ci = cwd.includes('\\')
  const head = p.slice(0, root.length + 1)
  const same = ci ? head.toLowerCase() === `${root}/`.toLowerCase() : head === `${root}/`
  return same && p.length > root.length + 1 ? p.slice(root.length + 1) : abs
}

export interface MentionMatch {
  start: number
  end: number
  query: string
}

/** Finds an active `@query` token ending at `cursor` (anywhere in `text`, not only the end). */
export function findMentionAtCursor(text: string, cursor: number): MentionMatch | null {
  const end = Math.max(0, Math.min(cursor, text.length))
  const before = text.slice(0, end)
  const m = /(^|\s)@([^\s@]*)$/.exec(before)
  if (!m) return null
  const start = m.index + m[1].length
  return { start, end, query: m[2] }
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function tokenRegex(token: string): RegExp {
  return new RegExp(`(^|[\\s([{"'])${escapeRegExp(token)}(?=$|[\\s,.;:!?()[\\]{}])`)
}

/** Whether a mention-linked token (e.g. `@src/parser.ts`) is still present intact in `text`. */
export function hasMentionToken(text: string, token: string): boolean {
  return tokenRegex(token).test(text)
}

/** Removes the first standalone occurrence of `token` and collapses one redundant inline space. */
export function removeMentionToken(text: string, token: string): string {
  const re = new RegExp(`(^|[\\s([{"'])${escapeRegExp(token)}(?=$|[\\s,.;:!?()[\\]{}])`)
  const m = re.exec(text)
  if (!m) return text
  const tokenStart = m.index + m[1].length
  const tokenEnd = tokenStart + token.length
  let left = text.slice(0, tokenStart)
  let right = text.slice(tokenEnd)
  if (left.endsWith(' ') && right.startsWith(' ')) right = right.slice(1)
  else if (left === '' && right.startsWith(' ')) right = right.slice(1)
  else if (right === '' && left.endsWith(' ')) left = left.slice(0, -1)
  return left + right
}

export interface MentionPickResult {
  text: string
  cursor: number
  token: string
  attachment: Attachment
}

/**
 * Cursor-aware `@` file-reference menu for a text box across primary `cwd` and attached
 * Workspace Scope `additionalDirectories`. Picking one replaces the active `@query` token with
 * `@path ` and returns the linked attachment and next caret position.
 */
export function useMention(
  api: AgyApi,
  cwd: string | undefined,
  text: string,
  cursor = text.length,
  additionalDirectories?: readonly string[]
): {
  open: boolean
  items: string[]
  index: number
  move(delta: number): void
  close(): void
  pick(i: number): MentionPickResult | null
} {
  const match = cwd ? findMentionAtCursor(text, cursor) : null
  const q = match ? match.query : null
  const extraKey = additionalDirectories?.length ? additionalDirectories.join('\0') : ''
  const [res, setRes] = useState<{
    cwd: string
    q: string | null
    extraKey: string
    items: string[]
  }>({
    cwd: '',
    q: null,
    extraKey: '',
    items: []
  })
  const dismissKey = `${cwd ?? ''}\0${text}\0${cursor}`
  const [dismissed, setDismissed] = useState<string | null>(null)
  const [sel, setSel] = useState({ cwd: '', q: '', i: 0 })

  useEffect(() => {
    if (q === null || !cwd) return
    let live = true
    const extra = extraKey ? extraKey.split('\0') : undefined
    const timer = setTimeout(() => {
      const req = extra ? api.searchFiles(cwd, q, extra) : api.searchFiles(cwd, q)
      req.then(
        (items) => live && setRes({ cwd, q, extraKey, items }),
        () => {}
      )
    }, DEBOUNCE_MS)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [api, cwd, q, extraKey])

  const items =
    cwd &&
    q !== null &&
    res.cwd === cwd &&
    res.q === q &&
    res.extraKey === extraKey &&
    dismissKey !== dismissed
      ? res.items
      : []
  const index = sel.cwd === cwd && sel.q === q ? Math.min(sel.i, Math.max(0, items.length - 1)) : 0
  return {
    open: items.length > 0,
    items,
    index,
    move: (delta) =>
      setSel({
        cwd: cwd ?? '',
        q: q ?? '',
        i: (index + delta + items.length) % Math.max(1, items.length)
      }),
    close: () => setDismissed(dismissKey),
    pick: (i) => {
      const rel = items[i]
      if (!rel || !match || !cwd) return null
      const token = `@${rel}`
      const after = text.slice(match.end)
      const insert = after.startsWith(' ') ? `${token}` : `${token} `
      const nextCursor = match.start + token.length + 1
      const name = rel.slice(rel.lastIndexOf('/') + 1)
      return {
        text: `${text.slice(0, match.start)}${insert}${after}`,
        cursor: Math.min(
          nextCursor,
          text.slice(0, match.start).length + insert.length + after.length
        ),
        token,
        attachment: { kind: 'file', path: absolute(cwd, rel), name }
      }
    }
  }
}
