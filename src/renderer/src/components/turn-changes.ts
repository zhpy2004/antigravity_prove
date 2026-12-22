import type { ToolItem } from '../../../shared/types'

type Edit = ToolItem['diffs'][number]
type Change = { kind: 'add' | 'del'; text: string }

// A last newline terminates the last line, it does not insert another blank one.
function lines(text: string): string[] {
  return text ? text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n') : []
}

/** Count the changed lines only. Bound the LCS work for large rewrites; never guess totals. */
function changedLines(edit: Edit): Change[] | undefined {
  const before = lines(edit.oldText ?? '')
  const after = lines(edit.newText)
  let left = 0
  let n = before.length
  let m = after.length
  while (left < n && left < m && before[left] === after[left]) left++
  while (n > left && m > left && before[n - 1] === after[m - 1]) {
    n--
    m--
  }
  const width = m - left + 1
  const size = width * (n - left + 1)
  if (size > 1_000_000) return undefined
  const lcs = new Uint32Array(size)
  const index = (i: number, j: number): number => (i - left) * width + j - left
  for (let i = n - 1; i >= left; i--) {
    for (let j = m - 1; j >= left; j--) {
      const k = index(i, j)
      lcs[k] =
        before[i] === after[j] ? 1 + lcs[k + width + 1] : Math.max(lcs[k + width], lcs[k + 1])
    }
  }
  const changed: Change[] = []
  let i = left
  let j = left
  while (i < n || j < m) {
    if (i < n && j < m && before[i] === after[j]) {
      i++
      j++
    } else if (j === m || (i < n && lcs[index(i + 1, j)] >= lcs[index(i, j + 1)])) {
      changed.push({ kind: 'del', text: before[i++] })
    } else changed.push({ kind: 'add', text: after[j++] })
  }
  return changed
}

/** Combine consecutive versions of the same file. Unrelated snippets stay separate. */
export function summarizeChanges(diffs: Edit[]): {
  files: number
  totals?: { added: number; removed: number }
  edits: { edit: Edit; changes?: Change[] }[]
} {
  const latest = new Map<string, Edit>()
  const edits: Edit[] = []
  for (const diff of diffs) {
    const prev = latest.get(diff.path)
    if (prev && prev.newText === diff.oldText) prev.newText = diff.newText
    else {
      const copy = { ...diff }
      latest.set(diff.path, copy)
      edits.push(copy)
    }
  }
  let added = 0
  let removed = 0
  let counted = true
  const visible = edits.filter((edit) => (edit.oldText ?? '') !== edit.newText)
  const files = new Set(visible.map((edit) => edit.path)).size
  const parts = visible.map((edit) => {
    const changes = changedLines(edit)
    if (!changes?.length) counted = false
    else
      for (const line of changes) {
        if (line.kind === 'add') added++
        else removed++
      }
    return { edit, changes }
  })
  return { files, totals: counted ? { added, removed } : undefined, edits: parts }
}
