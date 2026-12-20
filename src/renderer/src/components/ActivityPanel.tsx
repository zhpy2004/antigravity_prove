import { useEffect, useState } from 'react'
import type { ActivityDetail, ActivityItem } from '../../../shared/activity'
import type { AgyApi } from '../../../shared/ipc-contract'
import { useI18n } from '../i18n'
import { LiveDuration } from './ActivityCard'
import { activitySubtitle, useActivitySnapshot } from './activity-state'
import { Icon } from './Icon'
import { formatElapsed } from './useElapsed'
import './activity-panel.css'

function TaskDetailView({
  item,
  detail
}: {
  item: ActivityItem | undefined
  detail: ActivityDetail | null
}): React.JSX.Element {
  const { t } = useI18n()
  const active = detail?.item ?? item
  const status = active?.status ?? 'running'
  const running = status === 'running'
  const failed = status === 'failed'
  const parts: string[] = []
  if (running) parts.push(t('activityStatusRunning'))
  else if (failed) parts.push(t('activityStatusFailed'))
  else parts.push(t('activityStatusCompleted'))
  if (!running && active?.exitCode !== undefined) {
    parts.push(t('activityExit', { code: active.exitCode }))
  }
  const durationSec =
    !running && active?.durationMs !== undefined ? Math.floor(active.durationMs / 1000) : undefined
  if (durationSec !== undefined) parts.push(formatElapsed(durationSec, t))

  const log = detail?.log ?? ''
  const emptyText =
    detail?.emptyReason === 'missing' ? t('activityLogMissing') : t('activityLogEmpty')

  return (
    <>
      <div className={`task-status-line${failed ? ' failed' : running ? '' : ' ok'}`}>
        {running ? (
          <span className="act-spin" aria-hidden="true" />
        ) : (
          <Icon name={failed ? 'alert' : 'check'} size={14} />
        )}
        <span>
          {parts.join(' · ')}
          {running && active?.startedAt !== undefined && (
            <>
              {' · '}
              <LiveDuration startedAt={active.startedAt} />
            </>
          )}
        </span>
        {detail?.truncated && (
          <span className="task-status-trunc">{t('activityLogTruncated')}</span>
        )}
      </div>
      <pre className={`task-log${log ? '' : ' task-log-empty'}`} aria-label={t('activityLog')}>
        {log || emptyText}
      </pre>
    </>
  )
}

/**
 * Claude-style minimal master-detail Activity panel inside the right dock.
 * Single 44px header: < back (detail only), truncated title, widen toggle, close.
 * Strictly read-only with zero per-item stop controls and zero disclaimer boxes.
 */
export function ActivityPanel({
  sessionId,
  api,
  selectedItemId,
  wide,
  onBack,
  onSelect,
  onToggleWide,
  onClose
}: {
  sessionId: string
  api: AgyApi
  selectedItemId?: string
  wide: boolean
  onBack: () => void
  onSelect: (itemId: string) => void
  onToggleWide: () => void
  onClose: () => void
}): React.JSX.Element {
  const { t } = useI18n()
  const snapshot = useActivitySnapshot(api, sessionId)
  const [detailState, setDetailState] = useState<{
    itemId: string
    detail: ActivityDetail | null
  } | null>(null)

  useEffect(() => {
    void api.activityWatch(sessionId)
    return () => {
      void api.activityWatch(null)
    }
  }, [api, sessionId])

  useEffect(() => {
    if (!selectedItemId) return
    let live = true
    let seq = 0
    const load = (): void => {
      const current = ++seq
      void api.activityDetail(sessionId, selectedItemId).then(
        (result) => {
          if (live && current === seq) setDetailState({ itemId: selectedItemId, detail: result })
        },
        () => {}
      )
    }
    load()
    const off = api.onHost((e) => {
      if (e.type === 'activity' && e.sessionId === sessionId) load()
    })
    return () => {
      live = false
      off()
    }
  }, [api, sessionId, selectedItemId])

  const detail =
    selectedItemId && detailState?.itemId === selectedItemId ? detailState.detail : null
  const selectedItem = selectedItemId
    ? ([...snapshot.running, ...snapshot.completed].find((it) => it.id === selectedItemId) ??
      detail?.item)
    : undefined
  const headerTitle = selectedItemId
    ? (selectedItem?.title ?? t('activityPanel'))
    : t('activityPanel')

  return (
    <>
      <div className="activity-dock-head">
        {selectedItemId && (
          <button
            type="button"
            className="activity-dock-icon-btn"
            aria-label={t('activityBack')}
            title={t('activityBack')}
            onClick={onBack}
          >
            <Icon name="chevronLeft" size={15} />
          </button>
        )}
        <div className="activity-dock-title" title={headerTitle}>
          {headerTitle}
        </div>
        <button
          type="button"
          className="activity-dock-icon-btn"
          aria-label={wide ? t('activityNarrow') : t('activityWiden')}
          title={wide ? t('activityNarrow') : t('activityWiden')}
          onClick={onToggleWide}
        >
          <Icon name={wide ? 'shrink' : 'expand'} size={14} />
        </button>
        <button
          type="button"
          className="activity-dock-icon-btn"
          aria-label={t('activityClose')}
          title={t('activityClose')}
          onClick={onClose}
        >
          <Icon name="x" size={15} />
        </button>
      </div>
      <div className="activity-dock-body">
        {selectedItemId ? (
          <TaskDetailView item={selectedItem} detail={detail} />
        ) : (
          <section className="act-section" aria-label={t('activityRunningSection')}>
            <div className="act-head">
              <span>{t('activityRunningSection')}</span>
            </div>
            {snapshot.running.length === 0 ? (
              <div className="act-empty">{t('activityEmptyRunning')}</div>
            ) : (
              snapshot.running.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="act-row"
                  onClick={() => onSelect(item.id)}
                >
                  <span className="act-row-icon">
                    <span className="act-spin" aria-hidden="true" />
                  </span>
                  <span className="act-row-main">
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
              ))
            )}
          </section>
        )}
      </div>
    </>
  )
}
