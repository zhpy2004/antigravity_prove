import { useState } from 'react'
import type { AgyApi } from '../../../shared/ipc-contract'
import { Icon } from './Icon'
import { useI18n } from '../i18n'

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
  const { t } = useI18n()
  const [open, setOpen] = useState(true)
  const pct = usage && usage.size > 0 ? Math.round((usage.used / usage.size) * 100) : null
  return (
    <section className="rail-card context-card" aria-label={t('context')}>
      <button
        type="button"
        className="rail-card-head"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <h4>{pct === null ? t('context') : t('contextPct', { pct })}</h4>
        <Icon name={open ? 'chevronDown' : 'chevronRight'} size={14} />
      </button>
      {open && (
        <div className="rail-card-body">
          {usage && pct !== null ? (
            <>
              <div
                className={`context-bar${pct >= 90 ? ' danger' : pct >= 70 ? ' warn' : ''}`}
                aria-hidden="true"
              >
                <span
                  style={{ width: `${Math.min(100, Math.max(pct, usage.used > 0 ? 1 : 0))}%` }}
                />
              </div>
              <div className="context-numbers">
                <span>{t('tokens', { used: fmt(usage.used), size: fmt(usage.size) })}</span>
                <span className="context-left">
                  {t('tokensLeft', { left: fmt(Math.max(0, usage.size - usage.used)) })}
                </span>
              </div>
            </>
          ) : (
            <div>—</div>
          )}
          <div>
            <button
              type="button"
              className="chip mono"
              title={t('compactTip')}
              onClick={() => void api.send(sessionId, '/compact')}
            >
              /compact
            </button>
          </div>
        </div>
      )}
    </section>
  )
}
