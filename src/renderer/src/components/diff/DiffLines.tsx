import { memo, useMemo } from 'react'
import type { DiffFile, DiffLine } from '../../../../shared/git-types'
import type { WordPart } from '../../../../shared/word-diff'
import { splitRows, wordParts } from './diff-rows'

const MARK = { add: '+', del: '-', ctx: ' ' } as const

function Text({ line, parts }: { line: DiffLine; parts?: WordPart[] }): React.JSX.Element {
  return (
    <span className="dp-text">
      {parts
        ? parts.map((p, i) => (p.changed ? <mark key={i}>{p.text}</mark> : p.text))
        : line.text}
    </span>
  )
}

function Cell({
  side,
  line,
  parts
}: {
  side: 'left' | 'right'
  line?: DiffLine
  parts?: WordPart[]
}): React.JSX.Element {
  if (!line) return <div className={`dp-cell ${side} empty`} />
  return (
    <div className={`dp-cell ${side} ${line.kind}`}>
      <span className="dp-no">{(side === 'left' ? line.oldNo : line.newNo) ?? ''}</span>
      <Text line={line} parts={parts} />
    </div>
  )
}

/**
 * The hunks of one file. Unified: old and new line numbers, a +/- column, the text.
 * Split: old on the left, new on the right. Word highlight marks the changed words of paired lines.
 */
export const DiffLines = memo(function DiffLines({
  file,
  layout = 'unified',
  wordHighlight = false
}: {
  file: DiffFile
  layout?: 'unified' | 'split'
  wordHighlight?: boolean
}): React.JSX.Element {
  const hunks = useMemo(
    () =>
      file.hunks.map((h) => ({
        h,
        parts: wordHighlight ? wordParts(h.lines) : new Map<DiffLine, WordPart[]>(),
        rows: layout === 'split' ? splitRows(h.lines) : []
      })),
    [file, layout, wordHighlight]
  )
  return (
    <div className={`dp-body ${layout}`}>
      {hunks.map(({ h, parts, rows }, hi) => (
        <div key={hi} className="dp-hunk">
          <div className="dp-hunk-bar" role="separator" aria-label={h.header}>
            {h.header}
          </div>
          {layout === 'split'
            ? rows.map((r, ri) => (
                <div key={ri} className="dp-row">
                  <Cell side="left" line={r.left} parts={r.left && parts.get(r.left)} />
                  <Cell side="right" line={r.right} parts={r.right && parts.get(r.right)} />
                </div>
              ))
            : h.lines.map((l, li) => (
                <div key={li} className={`dp-line ${l.kind}`}>
                  <span className="dp-no">{l.oldNo ?? ''}</span>
                  <span className="dp-no">{l.newNo ?? ''}</span>
                  <span className="dp-mark" aria-hidden="true">
                    {MARK[l.kind]}
                  </span>
                  <Text line={l} parts={parts.get(l)} />
                </div>
              ))}
        </div>
      ))}
    </div>
  )
})
