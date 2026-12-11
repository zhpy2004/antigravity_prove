import { files } from './native'
import type { DiffRequest, FileStat } from '../../../shared/git-types'

// Keep the three diff scopes tied to the same files the editor reads and writes.
const committed: Record<string, string> = {
  ...files,
  'src/parser.ts': files['src/parser.ts'].replace('input.trim()', 'input')
}
const parent = {
  ...committed,
  'README.md': committed['README.md'].replace('Antigravity Desktop', 'Antigravity')
}

export function changes(
  request: DiffRequest = { scope: 'all' },
  compareHead = false
): {
  files: FileStat[]
  patch: string
  additions: number
  deletions: number
  dirty: boolean
} {
  const before: Record<string, string> =
    request.scope === 'uncommitted' || compareHead ? committed : parent
  const after: Record<string, string> = request.scope === 'commit' ? committed : files
  const stats: FileStat[] = []
  const patches: string[] = []
  const normalize = (line: string): string =>
    request.ignoreWhitespace ? line.replace(/\s/g, '') : line
  for (const [path, original] of Object.entries(before)) {
    if (original === after[path]) continue
    const a = original.trimEnd().split('\n'),
      b = after[path].trimEnd().split('\n')
    let top = 0,
      bottom = 0
    while (top < Math.min(a.length, b.length) && normalize(a[top]) === normalize(b[top])) top++
    while (
      bottom < Math.min(a.length, b.length) - top &&
      normalize(a[a.length - 1 - bottom]) === normalize(b[b.length - 1 - bottom])
    )
      bottom++
    const removed = a.slice(top, a.length - bottom),
      added = b.slice(top, b.length - bottom)
    if (!removed.length && !added.length) continue
    stats.push({
      path,
      status: 'M',
      additions: added.length,
      deletions: removed.length,
      binary: false,
      untracked: false,
      skipped: false
    })
    const start = Math.max(0, top - 3),
      tail = Math.min(3, bottom)
    const hunk = [
      ...a.slice(start, top).map((t) => ' ' + t),
      ...removed.map((t) => '-' + t),
      ...added.map((t) => '+' + t),
      ...a.slice(a.length - bottom, a.length - bottom + tail).map((t) => ' ' + t)
    ]
    patches.push(
      'diff --git a/' + path + ' b/' + path,
      '--- a/' + path,
      '+++ b/' + path,
      '@@ -' +
        (start + 1) +
        ',' +
        (top - start + removed.length + tail) +
        ' +' +
        (start + 1) +
        ',' +
        (top - start + added.length + tail) +
        ' @@',
      ...hunk
    )
  }
  return {
    files: stats,
    patch: patches.join('\n') + '\n',
    additions: stats.reduce((n, f) => n + f.additions, 0),
    deletions: stats.reduce((n, f) => n + f.deletions, 0),
    dirty: Object.entries(committed).some(([p, t]) => files[p] !== t)
  }
}
