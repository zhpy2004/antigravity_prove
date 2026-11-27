/**
 * agy sends a file change as whole old/new text, not hunks. Show it line by line with a
 * -/+ gutter (drawn in CSS, so copied text stays clean): old lines first, then new.
 * No line-matching is attempted.
 */
export function Diff({
  path,
  oldText,
  newText,
  showPath = true
}: {
  path: string
  oldText?: string
  newText: string
  showPath?: boolean
}): React.JSX.Element {
  const lines = (text: string): string[] => text.replace(/\r\n/g, '\n').split('\n')
  return (
    <div className="diff">
      {showPath && <div className="diff-path">{path}</div>}
      <pre className="diff-body">
        {oldText !== undefined &&
          oldText !== '' &&
          lines(oldText).map((l, i) => (
            <span className="diff-line del" key={`d${i}`}>
              {l}
            </span>
          ))}
        {lines(newText).map((l, i) => (
          <span className="diff-line add" key={`a${i}`}>
            {l}
          </span>
        ))}
      </pre>
    </div>
  )
}
