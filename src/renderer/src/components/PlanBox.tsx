import { useState } from 'react'
import type { AgyApi } from '../../../shared/ipc-contract'
import type { SessionView } from '../../../shared/types'
import { CollapsiblePanel } from './CollapsiblePanel'
import { Icon } from './Icon'
import { useI18n, type MessageKey } from '../i18n'

const STEP_LABEL: Record<SessionView['plan'][number]['status'], MessageKey> = {
  completed: 'stepCompleted',
  in_progress: 'stepInProgress',
  pending: 'stepPending'
}

/** Pinned between the conversation and the composer: live plan while running, recap after. */
export function PlanBox({
  view,
  sessionId,
  api
}: {
  view: SessionView
  sessionId: string
  api: AgyApi
}): React.JSX.Element | null {
  const { t } = useI18n()
  const [collapsed, setCollapsed] = useState(false)
  const showPlan = view.running && view.plan.length > 0
  if (!showPlan && !view.wrapup) return null
  const done = view.plan.filter((s) => s.status === 'completed').length
  const current = view.plan.find((s) => s.status === 'in_progress')
  return (
    <section className="plan-box" aria-label={t('plan')}>
      {showPlan && (
        <>
          <button
            type="button"
            className="plan-head"
            aria-expanded={!collapsed}
            onClick={() => setCollapsed(!collapsed)}
          >
            <Icon name="chevronRight" size={14} className="disc-chev" />
            <span className="plan-count">
              {t('planProgress', { done, total: view.plan.length })}
            </span>
            {collapsed && current && <span className="plan-current">{current.content}</span>}
            <span className="plan-meter" aria-hidden="true">
              <span style={{ width: `${(done / view.plan.length) * 100}%` }} />
            </span>
          </button>
          <CollapsiblePanel open={!collapsed}>
            <ol className="plan-steps">
              {view.plan.map((s, i) => (
                <li
                  key={i}
                  className={`${s.status === 'in_progress' ? 'current' : ''} step-${s.status}`.trim()}
                >
                  <span className="step-mark" aria-label={t(STEP_LABEL[s.status])}>
                    {s.status === 'completed' && <Icon name="check" size={11} />}
                  </span>
                  <span>{s.content}</span>
                </li>
              ))}
            </ol>
          </CollapsiblePanel>
        </>
      )}
      {view.wrapup && (
        <div className="recap">
          <p>
            <Icon name="check" size={14} className="recap-mark" />
            <span>{view.wrapup.recap}</span>
          </p>
          {view.wrapup.actions.length > 0 && (
            <div className="card-actions">
              {view.wrapup.actions.map((a, i) => (
                <button
                  type="button"
                  key={i}
                  className={i === 0 ? 'btn primary' : 'btn'}
                  onClick={() => void api.send(sessionId, a.prompt)}
                >
                  {a.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
