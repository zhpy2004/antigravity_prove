import { memo, useContext } from 'react'
import { fileUrlToPath } from '../../../shared/paths'
import type { ToolItem } from '../../../shared/types'
import { FilePreviewContext } from '../file-links'
import { useI18n } from '../i18n'
import { useDisclosureState } from '../session-continuity'
import { RawParamsToggle } from './ActivityStepBody'
import { CollapsiblePanel } from './CollapsiblePanel'
import { Diff } from './Diff'
import { Icon } from './Icon'
import { KIND_ICON, toolLineLabel } from './tool-label'
import { ToolResults } from './ToolResults'
import { toolFailed } from './turn-activity'
import { formatElapsed, useElapsed } from './useElapsed'

/** One line per tool call; click to expand. */
export const ToolRow = memo(function ToolRow({
  item,
  sessionId,
  live = false,
  onOpenActivity
}: {
  item: ToolItem
  sessionId?: string
  live?: boolean
  onOpenActivity?: (item: ToolItem) => void
}): React.JSX.Element {
  const { t, lang } = useI18n()
  const openPreview = useContext(FilePreviewContext)
  const [open, toggleOpen] = useDisclosureState(sessionId, `tool:${item.id}`)
  const failed = toolFailed(item)
  const isLive = live && !failed && (item.status === 'in_progress' || item.status === 'pending')
  const canOpenActivity =
    isLive && !!onOpenActivity && (item.kind === 'execute' || item.name === 'invoke_subagent')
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
      onClick={toggleOpen}
    >
      <Icon name={KIND_ICON[item.kind] ?? 'tool'} />
      {failure && <span className="tool-failure">{failure}</span>}
      <span className={`tool-summary${isLive ? ' shimmer-text' : ''}`} title={path ?? item.title}>
        {line}
      </span>
      {!!item.images?.length && (
        <span className="tool-meta">{t('toolImages', { count: item.images.length })}</span>
      )}
      {item.startedAt !== undefined && (
        <span className="tool-meta">{formatElapsed(seconds, t)}</span>
      )}
      {failed ? (
        <Icon name="x" size={14} className="tool-state" />
      ) : item.status === 'completed' ? null : (
        <span className="tool-state" aria-label={item.status} />
      )}
    </button>
  )
  return (
    <div
      className={`tool-row status-${failed ? 'failed' : item.status}${isLive ? ' live-row' : ''}${open ? ' open' : ''}`}
      data-testid="tool-row"
    >
      {canOpenActivity ? (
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
      <CollapsiblePanel open={open}>
        <div className="tool-detail">
          <div className="tool-name">{item.name}</div>
          {item.paths.length > 0 && (
            <ul className="file-list">
              {item.paths.map((rawPath) => {
                const targetPath = fileUrlToPath(rawPath) ?? rawPath
                return (
                  <li key={rawPath}>
                    <button
                      type="button"
                      className="file-link"
                      title={targetPath}
                      onClick={(e) => openPreview({ path: targetPath }, e.currentTarget)}
                    >
                      <Icon name="file" size={12} />
                      <span className="file-link-path">{targetPath}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
          <RawParamsToggle calls={[item]} />
          {item.diffs.map((d, i) => (
            <Diff key={`${d.path}-${i}`} path={d.path} oldText={d.oldText} newText={d.newText} />
          ))}
          <ToolResults item={item} />
        </div>
      </CollapsiblePanel>
    </div>
  )
})
