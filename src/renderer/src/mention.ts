import { useEffect, useState } from 'react'
import type { AgyApi } from '../../shared/ipc-contract'
import type { Attachment } from '../../shared/types'

const DEBOUNCE_MS = 150

/** "C:\w" + "src/a.ts" → "C:\w\src\a.ts" (the folder's own separator). */
export function absolute(cwd: string, rel: string): string {
  const sep = cwd.includes('\\') ? '\\' : '/'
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

/**
 * `@` file-reference menu for a text box: while the text ends with "@word", search `cwd`
 * (debounced) and offer the matches. Picking one writes "@path " and returns a file
 * attachment for it. No folder, no menu.
 */
export function useMention(
  api: AgyApi,
  cwd: string | undefined,
  text: string
): {
  open: boolean
  items: string[]
  index: number
  move(delta: number): void
  close(): void
  pick(i: number): { text: string; attachment: Attachment } | null
} {
  const m = cwd ? /(^|\s)@([^\s@]*)$/.exec(text) : null
  const q = m ? m[2] : null
  const [res, setRes] = useState<{ q: string | null; items: string[] }>({ q: null, items: [] })
  const [dismissed, setDismissed] = useState<string | null>(null)
  const [sel, setSel] = useState({ q: '', i: 0 })

  useEffect(() => {
    if (q === null || !cwd) return
    let live = true
    const timer = setTimeout(() => {
      api.searchFiles(cwd, q).then(
        (items) => live && setRes({ q, items }),
        () => {}
      )
    }, DEBOUNCE_MS)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [api, cwd, q])

  const items = q !== null && res.q === q && text !== dismissed ? res.items : []
  const index = sel.q === q ? Math.min(sel.i, Math.max(0, items.length - 1)) : 0
  return {
    open: items.length > 0,
    items,
    index,
    move: (delta) =>
      setSel({ q: q ?? '', i: (index + delta + items.length) % Math.max(1, items.length) }),
    close: () => setDismissed(text),
    pick: (i) => {
      const rel = items[i]
      if (!rel || q === null || !cwd) return null
      const name = rel.slice(rel.lastIndexOf('/') + 1)
      return {
        text: `${text.slice(0, text.length - q.length - 1)}@${rel} `,
        attachment: { kind: 'file', path: absolute(cwd, rel), name }
      }
    }
  }
}
