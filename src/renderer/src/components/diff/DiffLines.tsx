import { memo } from 'react'
import type { DiffFile } from '../../../../shared/git-types'

const MARK = { add: '+', del: '-', ctx: ' ' } as const

/** The hunks of one file, unified: old and new line numbers, a +/- column, the text. */
export const DiffLines = memo(function DiffLines({ file }: { file: DiffFile }): React.JSX.Element {
  return (
    <div className="dp-body">
      {file.hunks.map((h, hi) => (
        <div key={hi} className="dp-hunk">
          <div className="dp-hunk-bar" role="separator" aria-label={h.header}>
            {h.header}
          </div>
          {h.lines.map((l, li) => (
            <div key={li} className={`dp-line ${l.kind}`}>
              <span className="dp-no">{l.oldNo ?? ''}</span>
              <span className="dp-no">{l.newNo ?? ''}</span>
              <span className="dp-mark" aria-hidden="true">
                {MARK[l.kind]}
              </span>
              <span className="dp-text">{l.text}</span>
            </div>
          ))}
        </div>
      ))}
    </div>
  )
})
