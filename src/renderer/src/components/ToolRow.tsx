import { useState } from 'react'
import { folderName } from '../../../shared/paths'
import type { ToolItem, ToolKind } from '../../../shared/types'
import type { ViewMode } from '../store'
import { ToolResults } from './ToolResults'
import { useElapsed, formatElapsed } from './useElapsed'
import { Diff } from './Diff'
import { Icon, type IconName } from './Icon'
import { useI18n, type MessageKey } from '../i18n'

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

// agy's own titles for file tools are "File /C:/long/path"; show "Read hello.txt" instead.
const FILE_VERB: Partial<Record<ToolKind, MessageKey>> = {
  read: 'readFile',
  edit: 'editFile',
  delete: 'deleteFile',
  move: 'moveFile'
}

/** One line per tool call; click to expand. Verbose view starts expanded. */
export function ToolRow({ item, mode }: { item: ToolItem; mode: ViewMode }): React.JSX.Element {
  const { t, lang } = useI18n()
  const [expanded, setExpanded] = useState<boolean | null>(null)
  const open = expanded ?? mode === 'verbose'
  const seconds = useElapsed(item.startedAt)
  const verb = FILE_VERB[item.kind]
  const path = item.paths[0]
  const fileLine = verb && path ? t(verb, { file: folderName(path) }) : ''
  const skill = item.kind === 'read' && path?.match(/(?:^|[\\/])([^\\/]+)[\\/]SKILL\.md$/i)?.[1]
  const line = skill
    ? (lang === 'zh' ? '读取技能 · ' : 'Read skill · ') + skill
    : item.summary || fileLine || item.title || item.name
  return (
    <div className={`tool-row status-${item.status}${open ? ' open' : ''}`} data-testid="tool-row">
      <button
        type="button"
        className="tool-line"
        aria-expanded={open}
        onClick={() => setExpanded(!open)}
      >
        <Icon name={KIND_ICON[item.kind] ?? 'tool'} />
        <span className="tool-summary" title={path ?? item.title}>
          {line}
        </span>
        {mode === 'verbose' && <span className="tool-name">{item.name}</span>}
        {!!item.images?.length && (
          <span className="tool-meta">{t('toolImages', { count: item.images.length })}</span>
        )}
        {item.startedAt !== undefined && (
          <span className="tool-meta">{formatElapsed(seconds, t)}</span>
        )}
        {item.status === 'completed' ? (
          <Icon name="check" size={14} className="tool-state" />
        ) : item.status === 'failed' ? (
          <Icon name="x" size={14} className="tool-state" />
        ) : (
          <span className="tool-state" aria-label={item.status} />
        )}
      </button>
      {item.startedAt !== undefined && seconds >= 30 && (
        <div role="status" className="tool-delay">
          {t(seconds >= 120 ? 'toolSlow' : 'toolWaiting')}
        </div>
      )}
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
            <Diff key={`${d.path}-${i}`} path={d.path} oldText={d.oldText} newText={d.newText} />
          ))}
          <ToolResults item={item} />
        </div>
      )}
    </div>
  )
}
