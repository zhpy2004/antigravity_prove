import { useState } from 'react'
import type { ToolItem, ToolKind } from '../../../shared/types'
import type { ViewMode } from '../store'
import { Icon, type IconName } from './Icon'

const KIND_ICON: Record<ToolKind, IconName> = {
  read: 'file',
  edit: 'pencil',
  delete: 'trash',
  move: 'move',
  search: 'search',
  execute: 'terminal',
  think: 'thought',
  fetch: 'globe',
  switch_mode: 'shield',
  other: 'tool'
}

/** One line per tool call; click to expand. Verbose view starts expanded. */
export function ToolRow({ item, mode }: { item: ToolItem; mode: ViewMode }): React.JSX.Element {
  const [expanded, setExpanded] = useState<boolean | null>(null)
  const open = expanded ?? mode === 'verbose'
  const line = item.summary || item.title || item.name
  return (
    <div className={`tool-row status-${item.status}${open ? ' open' : ''}`} data-testid="tool-row">
      <button
        type="button"
        className="tool-line"
        aria-expanded={open}
        onClick={() => setExpanded(!open)}
      >
        <Icon name={KIND_ICON[item.kind] ?? 'tool'} />
        <span className="tool-summary">{line}</span>
        {mode === 'verbose' && <span className="tool-name">{item.name}</span>}
        {item.status === 'completed' ? (
          <Icon name="check" size={14} className="tool-state" />
        ) : item.status === 'failed' ? (
          <Icon name="x" size={14} className="tool-state" />
        ) : (
          <span className="tool-state" aria-label={item.status} />
        )}
      </button>
      {open && (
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
