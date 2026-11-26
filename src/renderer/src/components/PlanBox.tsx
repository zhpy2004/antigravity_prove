import type { AgyApi } from '../../../shared/ipc-contract'
import type { SessionView } from '../../../shared/types'
import { Icon } from './Icon'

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
  const showPlan = view.running && view.plan.length > 0
  if (!showPlan && !view.wrapup) return null
  return (
    <section className="plan-box" aria-label="Plan">
      {showPlan && (
        <ol className="plan-steps">
          {view.plan.map((s, i) => (
            <li
              key={i}
              className={`${s.status === 'in_progress' ? 'current' : ''} step-${s.status}`.trim()}
            >
              <span className="step-mark" aria-label={s.status.replace('_', ' ')}>
                {s.status === 'completed' && <Icon name="check" size={11} />}
              </span>
              <span>{s.content}</span>
            </li>
          ))}
        </ol>
      )}
      {view.wrapup && (
        <div className="recap">
          <p>{view.wrapup.recap}</p>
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
