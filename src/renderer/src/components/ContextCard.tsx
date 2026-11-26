import type { AgyApi } from '../../../shared/ipc-contract'

const fmt = (n: number): string => n.toLocaleString('en-US')

/** Only agy's usage_update used/size — no invented breakdown or auto-compact threshold. */
export function ContextCard({
  usage,
  sessionId,
  api
}: {
  usage: { used: number; size: number } | null
  sessionId: string
  api: AgyApi
}): React.JSX.Element {
  const pct = usage && usage.size > 0 ? Math.round((usage.used / usage.size) * 100) : null
  return (
    <section className="card context-card" aria-label="Context">
      <h4>{pct === null ? 'Context' : `Context · ${pct}%`}</h4>
      {usage && pct !== null ? (
        <>
          <div className="context-bar" aria-hidden="true">
            <span style={{ width: `${Math.min(100, Math.max(pct, usage.used > 0 ? 1 : 0))}%` }} />
          </div>
          <div>{`${fmt(usage.used)} / ${fmt(usage.size)} tokens`}</div>
        </>
      ) : (
        <div>—</div>
      )}
      <div className="card-actions">
        <button type="button" onClick={() => void api.send(sessionId, '/compact')}>
          /compact
        </button>
      </div>
    </section>
  )
}
