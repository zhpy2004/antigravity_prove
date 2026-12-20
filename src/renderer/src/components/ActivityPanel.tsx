import { useEffect, useState, type ReactNode } from 'react'
import type {
  ActivityDetail,
  ActivityItem,
  ActivitySubagentCounts,
  ActivitySubagentStep
} from '../../../shared/activity'
import type { AgyApi } from '../../../shared/ipc-contract'
import { useI18n, type Translate } from '../i18n'
import { LiveDuration } from './ActivityCard'
import { activityCompletedSummary, activitySubtitle, useActivitySnapshot } from './activity-state'
import { Icon } from './Icon'
import { formatElapsed } from './useElapsed'
import './activity-panel.css'

function formatStepGroupLabel(
  counts: ActivitySubagentCounts | undefined,
  fallback: string,
  t: Translate
): string {
  if (!counts) return fallback
  const parts: string[] = []
  if (counts.read) {
    parts.push(
      counts.read === 1
        ? t('activityStepReadOne')
        : t('activityStepReadMany', { count: counts.read })
    )
  }
  if (counts.edit) {
    parts.push(
      counts.edit === 1
        ? t('activityStepEditOne')
        : t('activityStepEditMany', { count: counts.edit })
    )
  }
  if (counts.search) {
    parts.push(
      counts.search === 1
        ? t('activityStepSearchOne')
        : t('activityStepSearchMany', { count: counts.search })
    )
  }
  if (counts.execute) {
    parts.push(
      counts.execute === 1
        ? t('activityStepExecOne')
        : t('activityStepExecMany', { count: counts.execute })
    )
  }
  if (counts.other) {
    parts.push(
      counts.other === 1
        ? t('activityStepOtherOne')
        : t('activityStepOtherMany', { count: counts.other })
    )
  }
  return parts.length ? parts.join(t('activityListSep')) : fallback
}

function SubagentStepGroup({
  step
}: {
  step: Extract<ActivitySubagentStep, { kind: 'group' }>
}): React.JSX.Element {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const label = formatStepGroupLabel(step.counts, step.label, t)
  return (
    <div className="sub-disc">
      <button
        type="button"
        className="sub-disc-toggle"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span>{label}</span>
        {step.delta && <span className="delta">{step.delta}</span>}
        <Icon name="chevronRight" size={12} className="chev" />
      </button>
      {open && step.details.length > 0 && (
        <div className="sub-disc-body">
          {step.details.map((line, i) => (
            <div key={`${i}:${line}`}>{line}</div>
          ))}
        </div>
      )}
    </div>
  )
}

function SubagentDetailView({
  item,
  detail
}: {
  item: ActivityItem | undefined
  detail: ActivityDetail | null
}): React.JSX.Element {
  const { t } = useI18n()
  const [promptOpen, setPromptOpen] = useState(false)
  const active = detail?.item ?? item
  const status = active?.status ?? 'running'
  const running = status === 'running'
  const model = detail?.model ?? active?.model
  const prompt = detail?.prompt ?? active?.prompt
  const isLongPrompt = Boolean(prompt && (prompt.length > 160 || prompt.includes('\n')))
  const steps = detail?.steps ?? []
  const reply = !running ? detail?.reply : undefined
  const lastStep = steps.at(-1)
  const showReply = Boolean(reply && !(lastStep?.kind === 'text' && lastStep.text === reply))
  const durationSec =
    !running && active?.durationMs !== undefined ? Math.floor(active.durationMs / 1000) : undefined

  return (
    <>
      {prompt && (
        <div className={`sub-prompt${isLongPrompt && !promptOpen ? ' clamped' : ''}`}>
          <div className="sub-prompt-text">{prompt}</div>
          {isLongPrompt && (
            <button
              type="button"
              className="sub-prompt-toggle"
              aria-expanded={promptOpen}
              onClick={() => setPromptOpen((v) => !v)}
            >
              {promptOpen ? t('activityPromptCollapse') : t('activityPromptShowMore')}
            </button>
          )}
        </div>
      )}
      {(model || (running && active?.startedAt !== undefined) || durationSec !== undefined) && (
        <div className="sub-model">
          {model ? t('activitySubagentModel', { model }) : ''}
          {model && ((running && active?.startedAt !== undefined) || durationSec !== undefined)
            ? ' · '
            : ''}
          {running && active?.startedAt !== undefined ? (
            <LiveDuration startedAt={active.startedAt} />
          ) : durationSec !== undefined ? (
            formatElapsed(durationSec, t)
          ) : null}
        </div>
      )}
      <div className="sub-stream">
        {steps.map((step, i) =>
          step.kind === 'group' ? (
            <SubagentStepGroup key={`grp:${i}:${step.label}`} step={step} />
          ) : (
            <p key={`txt:${i}`}>{step.text}</p>
          )
        )}
        {running ? (
          <div className="sub-live-line">
            <span className="act-spin" aria-hidden="true" />
            <span>
              {t('activitySubagentWorking')}
              {active?.startedAt !== undefined && (
                <>
                  {' '}
                  <LiveDuration startedAt={active.startedAt} />
                </>
              )}
            </span>
          </div>
        ) : showReply ? (
          <p>{reply}</p>
        ) : steps.length === 0 && !prompt ? (
          <div className="act-empty">{t('activitySubagentEmpty')}</div>
        ) : null}
      </div>
    </>
  )
}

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
  onClose,
  headerMenu
}: {
  sessionId: string
  api: AgyApi
  selectedItemId?: string
  wide: boolean
  onBack: () => void
  onSelect: (itemId: string) => void
  onToggleWide: () => void
  onClose: () => void
  headerMenu?: ReactNode
}): React.JSX.Element {
  const { t } = useI18n()
  const snapshot = useActivitySnapshot(api, sessionId)
  const [detailState, setDetailState] = useState<{
    sessionId: string
    itemId: string
    detail: ActivityDetail | null
  } | null>(null)

  useEffect(() => {
    void api.activityWatch(sessionId).catch(() => {})
    return () => {
      void api.activityWatch(null).catch(() => {})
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
          if (live && current === seq) {
            setDetailState({ sessionId, itemId: selectedItemId, detail: result })
          }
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
    selectedItemId && detailState?.sessionId === sessionId && detailState.itemId === selectedItemId
      ? detailState.detail
      : null
  const selectedItem = selectedItemId
    ? ([...snapshot.running, ...snapshot.completed].find((it) => it.id === selectedItemId) ??
      detail?.item)
    : undefined
  const headerTitle = selectedItemId
    ? (selectedItem?.role ?? selectedItem?.title ?? t('activityPanel'))
    : t('activityPanel')
  const isSubagentDetail = (detail?.item ?? selectedItem)?.kind === 'subagent'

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
        {!selectedItemId && headerMenu}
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
          isSubagentDetail ? (
            <SubagentDetailView key={selectedItemId} item={selectedItem} detail={detail} />
          ) : (
            <TaskDetailView item={selectedItem} detail={detail} />
          )
        ) : (
          <>
            {snapshot.running.length > 0 && (
              <section className="act-section" aria-label={t('activityRunningSection')}>
                <div className="act-head">
                  <span>{t('activityRunningSection')}</span>
                </div>
                {snapshot.running.map((item) => (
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
                ))}
              </section>
            )}
            <section className="act-section" aria-label={t('activityCompletedSection')}>
              <div className="act-head">
                <span>{t('activityCompletedSection')}</span>
                {snapshot.completed.length > 0 && (
                  <button
                    type="button"
                    className="act-clear"
                    onClick={() => {
                      void api.activityClear(sessionId).catch(() => {})
                    }}
                  >
                    {t('activityClear')}
                  </button>
                )}
              </div>
              {snapshot.completed.length === 0 ? (
                <div className="act-empty">{t('activityEmptyCompleted')}</div>
              ) : (
                snapshot.completed.map((item) => (
                  <div key={item.id} className="act-row-wrap">
                    <button type="button" className="act-row" onClick={() => onSelect(item.id)}>
                      <span
                        className={`act-row-icon ${item.status === 'failed' ? 'failed' : item.kind === 'task' ? 'ok' : 'idle'}`}
                      >
                        <Icon
                          name={
                            item.status === 'failed'
                              ? 'alert'
                              : item.kind === 'task'
                                ? 'check'
                                : 'bot'
                          }
                          size={14}
                        />
                      </span>
                      <span className="act-row-main">
                        <b>{item.kind === 'task' ? <code>{item.title}</code> : item.title}</b>
                        <span>{activityCompletedSummary(item, t)}</span>
                      </span>
                      <Icon name="chevronRight" size={13} className="act-row-chev" />
                    </button>
                    <button
                      type="button"
                      className="act-row-x"
                      aria-label={t('activityDismissItem', { title: item.title })}
                      title={t('activityClear')}
                      onClick={() => {
                        void api.activityClear(sessionId, item.id).catch(() => {})
                      }}
                    >
                      <Icon name="x" size={12} />
                    </button>
                  </div>
                ))
              )}
            </section>
          </>
        )}
      </div>
    </>
  )
}
