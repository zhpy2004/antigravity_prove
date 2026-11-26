import { useState } from 'react'
import type { AgyApi } from '../../../shared/ipc-contract'
import type { SessionView } from '../../../shared/types'
import { ContextCard } from './ContextCard'

/** Right-hand rail. M1 has only the Context card; the other cards arrive in later milestones. */
export function SessionRail({ view, api }: { view: SessionView; api: AgyApi }): React.JSX.Element {
  const [shown, setShown] = useState(true)
  if (!shown) {
    return (
      <aside className="rail rail-collapsed" style={{ width: 'auto' }}>
        <button
          type="button"
          aria-label="Show session rail"
          title="Show session rail"
          onClick={() => setShown(true)}
        >
          ⟨
        </button>
      </aside>
    )
  }
  return (
    <aside className="rail" aria-label="Session rail">
      <div className="card-actions" style={{ marginTop: 0, justifyContent: 'flex-end' }}>
        <button
          type="button"
          aria-label="Hide session rail"
          title="Hide session rail"
          onClick={() => setShown(false)}
        >
          ⟩
        </button>
      </div>
      <ContextCard usage={view.usage} sessionId={view.sessionId} api={api} />
    </aside>
  )
}
