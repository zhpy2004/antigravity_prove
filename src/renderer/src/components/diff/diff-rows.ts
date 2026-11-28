import type { DiffLine } from '../../../../shared/git-types'
import { wordDiff, type WordPart } from '../../../../shared/word-diff'

/** One side-by-side row; a side with nothing on it is left out. */
export interface SplitRow {
  left?: DiffLine
  right?: DiffLine
}

type Block = { ctx: number } | { dels: number[]; adds: number[] }

/** Lines as context lines and change runs (a run of deletions plus the additions after it). */
function blocks(lines: DiffLine[]): Block[] {
  const out: Block[] = []
  let run: { dels: number[]; adds: number[] } | null = null
  lines.forEach((l, i) => {
    if (l.kind === 'ctx') {
      run = null
      out.push({ ctx: i })
      return
    }
    // An addition closes the deletions of its run; a deletion after one starts a new run.
    if (!run || (l.kind === 'del' && run.adds.length > 0)) {
      run = { dels: [], adds: [] }
      out.push(run)
    }
    if (l.kind === 'del') run.dels.push(i)
    else run.adds.push(i)
  })
  return out
}

/** Split view: deletions and additions of a run side by side, row by row. */
export function splitRows(lines: DiffLine[]): SplitRow[] {
  const rows: SplitRow[] = []
  for (const b of blocks(lines)) {
    if ('ctx' in b) {
      rows.push({ left: lines[b.ctx], right: lines[b.ctx] })
      continue
    }
    const n = Math.max(b.dels.length, b.adds.length)
    for (let k = 0; k < n; k++)
      rows.push({
        left: k < b.dels.length ? lines[b.dels[k]] : undefined,
        right: k < b.adds.length ? lines[b.adds[k]] : undefined
      })
  }
  return rows
}

/** Changed / unchanged pieces for the lines that pair up (i-th deletion with i-th addition). */
export function wordParts(lines: DiffLine[]): Map<DiffLine, WordPart[]> {
  const out = new Map<DiffLine, WordPart[]>()
  for (const b of blocks(lines)) {
    if ('ctx' in b) continue
    const n = Math.min(b.dels.length, b.adds.length)
    for (let k = 0; k < n; k++) {
      const d = lines[b.dels[k]]
      const a = lines[b.adds[k]]
      const w = wordDiff(d.text, a.text)
      out.set(d, w.a)
      out.set(a, w.b)
    }
  }
  return out
}
