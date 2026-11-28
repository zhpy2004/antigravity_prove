import type { WorktreeRecord } from './git-types'

/** A worktree is removed this long after the later of its archive time and its last open. */
export const GC_AFTER_MS = 30 * 24 * 3600_000

/** Entries of `git status --porcelain -z`; a rename/copy carries its source as an extra entry. */
function entries(porcelainZ: string): string[] {
  const parts = porcelainZ.split('\0').filter((p) => p !== '')
  const out: string[] = []
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]
    if (p[0] === 'R' || p[0] === 'C' || p[1] === 'R' || p[1] === 'C') {
      out.push(`${p}\0${parts[i + 1] ?? ''}`)
      i++
    } else out.push(p)
  }
  return out
}

/** Number of changed files in `git status --porcelain -z` output. */
export function countPorcelainZ(porcelainZ: string): number {
  return entries(porcelainZ).length
}

/** cyrb53: a small stable string hash (this file must stay browser-safe, so no node:crypto). */
function hash(s: string): string {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 2654435761)
    h2 = Math.imul(h2 ^ c, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16)
}

/**
 * `null` when nothing is changed; otherwise a stable fingerprint of the changed paths plus
 * `content` (a digest input of what the changes contain: the patch and the untracked files' stat).
 * The `v2:` prefix keeps a fingerprint made from paths alone (older versions) from matching.
 */
export function statusFingerprint(porcelainZ: string, content = ''): string | null {
  const list = entries(porcelainZ)
  if (list.length === 0) return null
  return `v2:${list.length}:${hash([...list].sort().join('\0') + '\0\0' + content)}`
}

/**
 * remove: due now. wait: will be due later (still open, or inside the 30 days).
 * keep: never collect it (not archived, changes that were not confirmed, nested worktree, not ready).
 */
export function gcDecision(
  r: WorktreeRecord,
  o: {
    now: number
    archivedAt?: number
    isOpen: boolean
    /** null = clean working tree. */
    statusFingerprint: string | null
    nestedWorktree: boolean
  }
): 'remove' | 'keep' | 'wait' {
  if (r.status !== 'ready') return 'keep'
  if (o.archivedAt === undefined) return 'keep'
  if (o.nestedWorktree) return 'keep'
  if (o.statusFingerprint !== null && o.statusFingerprint !== r.archiveConfirmedDirty) return 'keep'
  if (o.isOpen) return 'wait'
  return o.now - Math.max(o.archivedAt, r.lastOpenedAt) >= GC_AFTER_MS ? 'remove' : 'wait'
}
