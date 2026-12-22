import { useEffect, useId, useRef, useState } from 'react'
import {
  groupForModel,
  groupStatus,
  parseUsage,
  type AgyCliResult,
  type UsageBucket
} from '../../../shared/agy-cli-data'
import type { AccountQuotaRefreshState } from '../../../shared/ipc-contract'
import { useI18n } from '../i18n'
import { formatClockHHMM, formatUntil } from '../time'
import { Icon } from './Icon'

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

/**
 * The current model's group and how much of its tightest window is used (0..1), with every
 * window agy lists for it. Null when /usage doesn't place the model or the group has no window.
 */
// eslint-disable-next-line react-refresh/only-export-components -- shared with the welcome card and pet
export function ringStatus(
  usage: AgyCliResult | undefined,
  modelName: string | undefined
): { group: string; used: number; buckets: UsageBucket[] } | null {
  if (!usage?.ok) return null
  const parsed = parseUsage(usage.data)
  const group = parsed ? groupForModel(parsed.groups, modelName) : undefined
  if (!group || group.buckets.length === 0) return null
  return { group: group.name, used: 1 - groupStatus(group).remaining, buckets: group.buckets }
}

/** One row per window agy reports: name, reset time (only once the window has started), used %, bar. */
export function QuotaWindowList({
  buckets,
  fetchedAt
}: {
  buckets: UsageBucket[]
  fetchedAt: number
}): React.JSX.Element {
  const { t } = useI18n()
  return (
    <ul className="quota-windows">
      {buckets.map((b) => {
        const used = Math.round((1 - b.remaining) * 100)
        const cls = used >= 100 ? 'used-up' : b.remaining < 0.2 ? 'low' : undefined
        return (
          <li key={b.id || b.window} className={cls}>
            <div className="quota-window-head">
              <span className="quota-window-name">
                {b.window === '5h'
                  ? t('window5h')
                  : b.window === 'weekly'
                    ? t('windowWeekly')
                    : b.name}
              </span>
              {b.resetAt && (
                <span className="quota-window-reset">
                  {t('quotaResetsIn', {
                    time: formatUntil(Date.parse(b.resetAt) - fetchedAt, t)
                  })}
                </span>
              )}
              <span className="quota-window-pct">{t('usedPct', { pct: used })}</span>
            </div>
            <div className="quota-bar" aria-hidden="true">
              <span style={{ width: `${Math.max(0, Math.min(100, used))}%` }} />
            </div>
          </li>
        )
      })}
    </ul>
  )
}

const R = 6
const CIRC = 2 * Math.PI * R
const POPOVER_STALE_MS = 60_000

/** Composer-bar figure: a ring of the used share of the model's group; click for all groups. */
export function QuotaRing({
  usage,
  modelName,
  fallback,
  onOpenUsage,
  quotaRefreshState = 'idle',
  onRefreshQuota
}: {
  usage: AgyCliResult | undefined
  modelName: string | undefined
  /** Shown when there is no figure (the plan name). */
  fallback?: string
  /** "View all": open the usage page in settings. */
  onOpenUsage?: () => void
  quotaRefreshState?: AccountQuotaRefreshState
  onRefreshQuota?: (force?: boolean) => void
}): React.JSX.Element | null {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const wrap = useRef<HTMLSpanElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const checkedOpen = useRef(false)
  const titleId = useId()
  const s = ringStatus(usage, modelName)

  useEffect(() => {
    if (!open) {
      checkedOpen.current = false
      return
    }
    if (!checkedOpen.current) {
      checkedOpen.current = true
      const stale = !usage?.ok || Date.now() - usage.fetchedAt >= POPOVER_STALE_MS
      if (stale && quotaRefreshState !== 'refreshing') {
        onRefreshQuota?.(false)
      }
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      setOpen(false)
      button.current?.focus()
    }
    const onDown = (e: MouseEvent): void => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onDown)
    }
  }, [open, usage, quotaRefreshState, onRefreshQuota])

  if (!s || !usage?.ok)
    return fallback ? (
      <span className="tier-badge" data-control="tier">
        {fallback}
      </span>
    ) : null
  const pct = Math.round(s.used * 100)
  const empty = pct >= 100
  const low = !empty && s.used > 0.8
  const busy = quotaRefreshState === 'refreshing'
  const allGroups = (parseUsage(usage.data)?.groups ?? []).filter((g) => g.buckets.length > 0)
  const orderedGroups = [
    ...allGroups.filter((g) => g.name === s.group),
    ...allGroups.filter((g) => g.name !== s.group)
  ]
  const updatedTime = formatClockHHMM(usage.fetchedAt)
  return (
    <span className="quota-ring-wrap" data-control="tier" ref={wrap}>
      <button
        type="button"
        ref={button}
        className={`quota-ring${empty ? ' empty' : low ? ' low' : ''}`}
        aria-label={t('quotaRingLabel', { group: s.group, pct })}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={fallback ? `${fallback} · ${s.group}` : s.group}
        onClick={() => setOpen((o) => !o)}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
          <circle className="ring-track" cx="8" cy="8" r={R} fill="none" strokeWidth="2.2" />
          <circle
            className="ring-arc"
            cx="8"
            cy="8"
            r={R}
            fill="none"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeDasharray={`${Math.min(1, s.used) * CIRC} ${CIRC}`}
            transform="rotate(-90 8 8)"
          />
        </svg>
      </button>
      {open && (
        <div className="quota-pop" role="dialog" aria-labelledby={titleId}>
          <div className="quota-pop-head">
            <span id={titleId} className="quota-pop-title">
              {t('quotaPopTitle')}
            </span>
            <span className="spacer" />
            {onRefreshQuota && (
              <button
                type="button"
                className="pop-refresh-btn"
                data-state={quotaRefreshState}
                aria-label={t('refreshQuota')}
                title={t('refreshQuota')}
                aria-busy={busy}
                disabled={busy}
                onClick={() => onRefreshQuota(true)}
              >
                <Icon name="refresh" size={13} className={busy ? 'spinning' : undefined} />
                {quotaRefreshState === 'error' && <i className="err-dot" aria-hidden="true" />}
              </button>
            )}
            <button
              type="button"
              className="quota-pop-all"
              onClick={() => {
                setOpen(false)
                onOpenUsage?.()
              }}
            >
              {t('viewAll')}
            </button>
          </div>
          <div className="quota-pop-groups">
            {orderedGroups.map((g) => {
              const isCurrent = g.name === s.group
              return (
                <div key={g.name} className={`quota-group-mini${isCurrent ? ' is-current' : ''}`}>
                  <div className="quota-group-mini-head">
                    <span className="quota-group-mini-title">
                      {g.name}
                      {isCurrent && <span className="badge-current">{t('current')}</span>}
                    </span>
                  </div>
                  <QuotaWindowList buckets={g.buckets} fetchedAt={usage.fetchedAt} />
                </div>
              )
            })}
          </div>
          <div className={quotaRefreshState === 'error' ? 'quota-pop-foot warn' : 'quota-pop-foot'}>
            <span>
              {quotaRefreshState === 'error'
                ? t('quotaUpdatedError', { time: updatedTime })
                : t('quotaUpdatedAt', { time: updatedTime })}
            </span>
            {quotaRefreshState === 'error' && onRefreshQuota && (
              <button type="button" className="quota-pop-all" onClick={() => onRefreshQuota(true)}>
                {t('retry')}
              </button>
            )}
          </div>
        </div>
      )}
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
      <Icon name="alert" size={14} />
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
