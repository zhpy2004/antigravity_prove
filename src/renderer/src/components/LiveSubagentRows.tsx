import type { ActivityItem } from '../../../shared/activity'
import { useI18n } from '../i18n'
import { LiveDuration } from './ActivityCard'
import { activitySubtitle } from './activity-state'
import { Icon } from './Icon'
import './activity-panel.css'

/**
 * Clickable live rows for running native Subagents, swarm workers, and desktop parallel sessions.
 * Stays visible even after ACP marks `invoke_subagent` completed in ~73ms. Zero per-item stop controls.
 */
export function LiveSubagentRows({
  items,
  onOpen
}: {
  items: ActivityItem[]
  onOpen?: (item: ActivityItem) => void
}): React.JSX.Element | null {
  const { t } = useI18n()
  if (items.length === 0) return null
  return (
    <div className="live-subagent-rows">
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          className="live-row live-subagent-row"
          onClick={() => onOpen?.(item)}
        >
          <span className="act-spin" aria-hidden="true" />
          <span className="live-subagent-lbl">
            {item.kind === 'task' ? <code>{item.title}</code> : (item.role ?? item.title)}
          </span>
          <span className="live-subagent-meta">{activitySubtitle(item, t)}</span>
          {item.startedAt !== undefined && (
            <span className="live-subagent-meta">
              <LiveDuration startedAt={item.startedAt} />
            </span>
          )}
          <span className="live-subagent-open">
            <span>{t('activityOpenDetail')}</span>
            <Icon name="chevronRight" size={12} />
          </span>
        </button>
      ))}
    </div>
  )
}
