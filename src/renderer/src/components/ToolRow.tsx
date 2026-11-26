import type { ToolItem } from '../../../shared/types'
import type { ViewMode } from '../store'

const STATUS_ICON: Record<ToolItem['status'], string> = {
  pending: '○',
  in_progress: '◐',
  completed: '●',
  failed: '✕'
}

export function ToolRow({ item, mode }: { item: ToolItem; mode: ViewMode }): React.JSX.Element {
  const line = item.summary || item.title || item.name
  return (
    <div className={`tool-row status-${item.status}`} data-testid="tool-row">
      <div className="tool-line">
        <span className="tool-status" aria-label={item.status}>
          {STATUS_ICON[item.status]}
        </span>
        <span className="tool-summary">{line}</span>
        {mode === 'verbose' && <span className="tool-name">{item.name}</span>}
      </div>
      {mode === 'verbose' && (
        <div className="tool-detail">
          {item.paths.length > 0 && (
            <ul className="tool-paths">
              {item.paths.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
          {item.rawInput !== undefined && (
            <pre className="tool-args">{JSON.stringify(item.rawInput, null, 2)}</pre>
          )}
          {item.diffs.map((d, i) => (
            <div className="diff" key={`${d.path}-${i}`}>
              <div className="diff-path">{d.path}</div>
              {d.oldText !== undefined && <pre className="diff-old">{d.oldText}</pre>}
              <pre className="diff-new">{d.newText}</pre>
            </div>
          ))}
          {item.output !== undefined && (
            <pre className="tool-output">
              {item.output}
              {item.exitCode !== undefined ? `\n[exit ${item.exitCode}]` : ''}
            </pre>
          )}
        </div>
      )}
    </div>
  )
}
