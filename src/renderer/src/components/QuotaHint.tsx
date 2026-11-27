import {
  groupForModel,
  groupStatus,
  parseUsage,
  type AgyCliResult
} from '../../../shared/agy-cli-data'
import { useI18n } from '../i18n'
import { formatUntil } from '../time'

interface Status {
  group: string
  remaining: number
  resetAt: string | null
}

/** The quota status of a model's group, or null when agy's /usage doesn't place it. */
function statusFor(usage: AgyCliResult | undefined, modelName: string | undefined): Status | null {
  if (!usage?.ok) return null
  const parsed = parseUsage(usage.data)
  const group = parsed ? groupForModel(parsed.groups, modelName) : undefined
  return group ? { group: group.name, ...groupStatus(group) } : null
}

/** Composer-bar figure: the remaining share of the current model's group. */
export function QuotaBadge({
  usage,
  modelName,
  fallback
}: {
  usage: AgyCliResult | undefined
  modelName: string | undefined
  /** Shown when there is no figure (the plan name). */
  fallback?: string
}): React.JSX.Element | null {
  const { t } = useI18n()
  const s = statusFor(usage, modelName)
  if (!s)
    return fallback ? (
      <span className="tier-badge" data-control="tier">
        {fallback}
      </span>
    ) : null
  const pct = Math.round(s.remaining * 100)
  return (
    <span
      data-control="tier"
      className={`quota-badge${pct === 0 ? ' empty' : pct < 20 ? ' low' : ''}`}
      aria-label={t('quotaLeft', { group: s.group, pct })}
      title={fallback ? `${fallback} · ${s.group}` : s.group}
    >
      {pct}%
    </span>
  )
}

/**
 * Shown when the current model's group is at 0%: says when it resets and offers every model
 * from a group that still has quota. Never blocks sending (agy answers with its own error).
 */
export function QuotaBanner({
  usage,
  modelName,
  models,
  onPick
}: {
  usage: AgyCliResult | undefined
  modelName: string | undefined
  /** The model choices agy offers (value + display name). */
  models: { value: string; name: string }[]
  onPick: (value: string) => void
}): React.JSX.Element | null {
  const { t } = useI18n()
  const s = statusFor(usage, modelName)
  if (!s || s.remaining > 0 || !usage?.ok) return null
  const parsed = parseUsage(usage.data)
  const others = models.filter((m) => {
    const g = parsed ? groupForModel(parsed.groups, m.name) : undefined
    return g && groupStatus(g).remaining > 0
  })
  const when = s.resetAt ? formatUntil(Date.parse(s.resetAt) - usage.fetchedAt, t) : null
  return (
    <div className="quota-banner" role="status" aria-label={t('quotaUsedUpTitle')}>
      <span>{when ? t('quotaUsedUp', { time: when }) : t('quotaUsedUpNoTime')}</span>
      {others.length > 0 && (
        <span className="quota-switch">
          {others.map((m) => (
            <button type="button" className="chip" key={m.value} onClick={() => onPick(m.value)}>
              {m.name}
            </button>
          ))}
        </span>
      )}
    </div>
  )
}
