import type { AgyApi } from '../../../shared/ipc-contract'
import type { SessionView } from '../../../shared/types'
import { ContextCard } from './ContextCard'

/**
 * Right-hand session rail (shown/hidden from the title bar). M1 has only the Context
 * card; the other cards arrive in later milestones.
 */
export function SessionRail({ view, api }: { view: SessionView; api: AgyApi }): React.JSX.Element {
  return (
    <aside className="rail" aria-label="Session rail">
      <ContextCard usage={view.usage} sessionId={view.sessionId} api={api} />
    </aside>
  )
}
