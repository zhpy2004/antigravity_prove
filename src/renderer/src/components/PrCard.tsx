import type { AgyApi } from '../../../shared/ipc-contract'
import type { PrUrl } from '../../../shared/agent-actions'

export function PrCard({ pr, api }: { pr: PrUrl; api: AgyApi }): React.JSX.Element {
  return (
    <button
      type="button"
      className="pr-card"
      title={pr.url}
      onClick={() => void api.openExternal(pr.url)}
    >
      <span className="pr-card-num">PR #{pr.number}</span>
      <span className="pr-card-repo">
        {pr.owner}/{pr.repo}
      </span>
    </button>
  )
}
