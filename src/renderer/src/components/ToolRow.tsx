import { useState } from 'react'
import type { ToolItem } from '../../../shared/types'
import { toolFailed } from './turn-activity'
import { ToolResults } from './ToolResults'
import { KIND_ICON, toolLineLabel } from './tool-label'
import { useElapsed, formatElapsed } from './useElapsed'
import { Diff } from './Diff'
import { Icon } from './Icon'
import { useI18n } from '../i18n'

/** One line per tool call; click to expand. */
export function ToolRow({
  item,
  live = false,
  onOpenActivity
}: {
  item: ToolItem
  live?: boolean
  onOpenActivity?: (item: ToolItem) => void
}): React.JSX.Element {
  const { t, lang } = useI18n()
  const [open, setOpen] = useState(false)
  const failed = toolFailed(item)
  const isLive = live && !failed && (item.status === 'in_progress' || item.status === 'pending')
  const failure = failed
    ? item.exitCode
      ? t('activityExit', { code: item.exitCode })
      : t('activityFailed')
    : ''
  const seconds = useElapsed(item.startedAt)
  const path = item.paths[0]
  const line = toolLineLabel(item, t, lang)
  const toggleButton = (
    <button
      type="button"
      className="tool-line"
      aria-expanded={open}
      aria-label={failure ? [failure, line].join(' ') : undefined}
      onClick={() => setOpen(!open)}
    >
      <Icon name={KIND_ICON[item.kind] ?? 'tool'} />
      {failure && <span className="tool-failure">{failure}</span>}
      <span className="tool-summary" title={path ?? item.title}>
        {line}
      </span>
      {!!item.images?.length && (
        <span className="tool-meta">{t('toolImages', { count: item.images.length })}</span>
      )}
      {item.startedAt !== undefined && (
        <span className="tool-meta">{formatElapsed(seconds, t)}</span>
      )}
      {!failed && item.status === 'completed' ? (
        <Icon name="check" size={14} className="tool-state" />
      ) : failed ? (
        <Icon name="x" size={14} className="tool-state" />
      ) : (
        <span className="tool-state" aria-label={item.status} />
      )}
    </button>
  )
  return (
    <div
      className={`tool-row status-${failed ? 'failed' : item.status}${isLive ? ' live-row' : ''}${open ? ' open' : ''}`}
      data-testid="tool-row"
    >
      {isLive && onOpenActivity ? (
        <div className="tool-live-head">
          {toggleButton}
          <button type="button" className="tool-open-activity" onClick={() => onOpenActivity(item)}>
            <span>{t('activityOpenDetail')}</span>
            <Icon name="chevronRight" size={12} />
          </button>
        </div>
      ) : (
        toggleButton
      )}
      {item.startedAt !== undefined && seconds >= 30 && (
        <div role="status" className="tool-delay">
          {t(seconds >= 120 ? 'toolSlow' : 'toolWaiting')}
        </div>
      )}
      {open && (
        <div className="tool-detail">
          <div className="tool-name">{item.name}</div>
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
