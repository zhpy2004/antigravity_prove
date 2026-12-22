import type { ActivityItem, ActivitySnapshot } from '../../../shared/activity'
import type { AgyApi } from '../../../shared/ipc-contract'
import { useI18n } from '../i18n'
import { activitySubtitle, useActivitySnapshot } from './activity-state'
import { Icon } from './Icon'
import { formatElapsed, useElapsed } from './useElapsed'
import './activity-panel.css'

export function LiveDuration({ startedAt }: { startedAt?: number }): React.JSX.Element | null {
  const { t } = useI18n()
  const seconds = useElapsed(startedAt)
  if (startedAt === undefined) return null
  return <>{formatElapsed(seconds, t)}</>
}

/**
 * Single unified right-rail Activity card directly below Context.
 * Hidden completely when zero items are running. Zero per-item stop controls.
 */
export function ActivityCard({
  sessionId,
  api,
  running,
  snapshot: provided,
  onOpenOverview,
  onOpenItem
}: {
  sessionId: string
  api: AgyApi
  running?: boolean
  snapshot?: ActivitySnapshot
  onOpenOverview: () => void
  onOpenItem: (item: ActivityItem) => void
}): React.JSX.Element | null {
  const { t } = useI18n()
  const fetched = useActivitySnapshot(api, provided ? '' : sessionId, running)
  const snapshot = provided ?? fetched
  if (snapshot.running.length === 0) return null

  return (
    <section className="rail-card rail-activity-card" aria-label={t('activityPanel')}>
      <div className="rail-activity-head">
        <h4>{t('activityPanel')}</h4>
        <button type="button" className="rail-head-link" onClick={onOpenOverview}>
          {t('activityRunningCount', { count: snapshot.running.length })}
        </button>
      </div>
      <div className="rail-act-list">
        {snapshot.running.map((item) => (
          <button
            key={item.id}
            type="button"
            className="rail-act-row"
            onClick={() => onOpenItem(item)}
          >
            <span className="act-spin" aria-hidden="true" />
            <span className="rail-row-info">
              <b>{item.kind === 'task' ? <code>{item.title}</code> : item.title}</b>
              <span>
                {activitySubtitle(item, t)}
                {item.startedAt !== undefined && (
                  <>
                    {' · '}
                    <LiveDuration startedAt={item.startedAt} />
                  </>
                )}
              </span>
            </span>
            <Icon name="chevronRight" size={13} className="act-row-chev" />
          </button>
        ))}
      </div>
    </section>
  )
}
