import { useEffect, useId, useMemo, useState } from 'react'
import { parseUsage, type AgyCliResult } from '../../../shared/agy-cli-data'
import type { AccountQuotaRefreshState, AgyApi } from '../../../shared/ipc-contract'
import { formatExact, formatTokens } from '../../../shared/format'
import { computeUsageStats, localDay, type RangeDays } from '../../../shared/usage-stats'
import type { UsageEntry } from '../../../shared/usage-summary'
import { useI18n } from '../i18n'
import { formatClockHHMM } from '../time'
import { Heatmap, RangeToggle } from './charts'
import { Icon } from './Icon'
import { QuotaWindowList } from './QuotaHint'

const MODELS_SHOWN = 4

/** The welcome-screen card: activity heatmap, headline figure, multi-group limits, model shares, footer. */
export function UsageOverview({
  api,
  usage,
  onOpenUsage,
  quotaRefreshState = 'idle',
  onRefreshQuota
}: {
  api: AgyApi
  usage: AgyCliResult | undefined
  onOpenUsage?: () => void
  quotaRefreshState?: AccountQuotaRefreshState
  onRefreshQuota?: () => void
}): React.JSX.Element {
  const { t } = useI18n()
  const [range, setRange] = useState<RangeDays>(30)
  const [logSeq, setLogSeq] = useState(0)
  const [loaded, setLoaded] = useState<{
    range: RangeDays
    entries: UsageEntry[]
    now: number
  } | null>(null)
  const limitsId = useId()

  useEffect(() => {
    let live = true
    api.usageLog(range).then(
      (entries) => live && setLoaded({ range, entries, now: Date.now() }),
      () => {} // no log: the card stays empty rather than showing made-up zeros
    )
    return () => {
      live = false
    }
  }, [api, range, logSeq])

  const triggerRefresh = (): void => {
    setLogSeq((n) => n + 1)
    onRefreshQuota?.()
  }

  // The previous range's figures stay on screen until the new log arrives (no height jump).
  const shown = loaded?.range ?? range
  const stats = useMemo(
    () => (loaded ? computeUsageStats(loaded.entries, loaded.now, loaded.range) : null),
    [loaded]
  )
  const parsed = useMemo(() => (usage?.ok ? parseUsage(usage.data) : null), [usage])
  const quotaGroups = useMemo(
    () => (parsed?.groups ?? []).filter((g) => g.buckets.length > 0),
    [parsed]
  )
  const dash = '—'

  const shares = stats ? stats.models.slice(0, MODELS_SHOWN) : []
  const otherShare = stats ? stats.models.slice(MODELS_SHOWN).reduce((a, m) => a + m.share, 0) : 0
  const pct = (share: number): string => `${Math.round(share * 100)}%`
  const busy = quotaRefreshState === 'refreshing'
  const updatedTime =
    usage?.ok && Number.isFinite(usage.fetchedAt) ? formatClockHHMM(usage.fetchedAt) : null
  const showStatus =
    !!onRefreshQuota &&
    (quotaRefreshState === 'refreshing' || quotaRefreshState === 'error' || updatedTime !== null)
  const statusClass =
    quotaRefreshState === 'error'
      ? 'catalog-status-bar warn'
      : quotaRefreshState === 'refreshing'
        ? 'catalog-status-bar info'
        : 'catalog-status-bar ok'
  const showLimits = Boolean(usage?.ok && quotaGroups.length > 0)

  const limitsBlock =
    showLimits && usage?.ok ? (
      <section className="ov-block" aria-labelledby={limitsId}>
        <div className="ov-block-head">
          <h3 id={limitsId}>{t('limits')}</h3>
          {onOpenUsage && (
            <button type="button" className="quota-pop-all" onClick={onOpenUsage}>
              {t('viewAll')}
            </button>
          )}
        </div>
        <div className="ov-limits-stack">
          {quotaGroups.map((g) => (
            <div className="quota-group-mini" key={g.name}>
              <div className="quota-group-mini-head">
                <h4 className="quota-group-mini-title">{g.name}</h4>
                {g.models.length > 0 && (
                  <span className="badge-neutral">
                    {g.models.length === 1
                      ? t('quotaModelCountOne')
                      : t('quotaModelCount', { count: g.models.length })}
                  </span>
                )}
              </div>
              <QuotaWindowList buckets={g.buckets} fetchedAt={usage.fetchedAt} />
            </div>
          ))}
        </div>
      </section>
    ) : null

  return (
    <section className="usage-overview" aria-label={t('usageOverview')}>
      <div className="ov-head">
        <h2>
          <Icon name="activity" size={15} />
          {t('usageOverview')}
        </h2>
        <div className="ov-head-actions">
          {onRefreshQuota && (
            <button
              type="button"
              className="catalog-refresh"
              data-state={quotaRefreshState}
              aria-busy={busy}
              disabled={busy}
              onClick={triggerRefresh}
            >
              <Icon name="refresh" size={13} className={busy ? 'spinning' : undefined} />
              <span>{busy ? t('refreshingCatalog') : t('refreshUsage')}</span>
            </button>
          )}
          <RangeToggle value={range} onChange={setRange} />
        </div>
      </div>
      {showStatus && (
        <div className={statusClass} aria-live="polite">
          <span className="catalog-status-main">
            {quotaRefreshState === 'refreshing' ? (
              <>
                <Icon name="refresh" size={13} className="spinning" />
                <span>
                  {updatedTime
                    ? t('quotaRefreshingCached', { time: updatedTime })
                    : t('quotaRefreshing')}
                </span>
              </>
            ) : quotaRefreshState === 'error' ? (
              <>
                <Icon name="alert" size={13} />
                <span>
                  {updatedTime
                    ? t('quotaRefreshErrorCached', { time: updatedTime })
                    : t('quotaRefreshErrorNoCache')}
                </span>
              </>
            ) : (
              <>
                <Icon name="checkCircle" size={13} />
                <span>{t('quotaSyncedAt', { time: updatedTime ?? '' })}</span>
              </>
            )}
          </span>
          {quotaRefreshState === 'error' && (
            <button type="button" className="btn sm quiet" onClick={triggerRefresh}>
              {t('retry')}
            </button>
          )}
        </div>
      )}
      {stats && stats.turns === 0 && !showLimits && (
        <p className="ov-empty">{t('overviewEmpty')}</p>
      )}
      {((stats && stats.turns > 0) || showLimits) && (
        <>
          <div className="ov-body">
            <div className="ov-left">
              {stats && stats.turns > 0 ? (
                <>
                  <Heatmap heat={stats.heat} label={t('usageOverview')} />
                  <div className="ov-hero">
                    <span
                      className="ov-big"
                      title={
                        stats.tokens !== null ? `${formatExact(stats.tokens)} tokens` : undefined
                      }
                    >
                      {stats.tokens !== null ? formatTokens(stats.tokens) : stats.turns}
                    </span>
                    <span className="ov-big-label">
                      {t(stats.tokens !== null ? 'tokensInDays' : 'turnsInDays', { n: shown })}
                    </span>
                  </div>
                  <p className="ov-line">
                    {t('activeLine', {
                      active: stats.activeDays,
                      span: stats.spanDays,
                      streak: stats.longestStreak,
                      sessions: stats.sessions
                    })}
                  </p>
                  {stats.tokensSince !== null && (
                    <p className="ov-note">
                      {t('tokensSince', { date: localDay(stats.tokensSince) })}
                    </p>
                  )}
                </>
              ) : stats ? (
                <div className="ov-empty-box">
                  <strong>{t('overviewEmpty')}</strong>
                  <span>{t('overviewEmptySub')}</span>
                </div>
              ) : null}
            </div>
            <div className="ov-right">
              {limitsBlock}
              {shares.length > 0 && (
                <section className="ov-block">
                  <h3>{t('modelShare')}</h3>
                  <ul className="ov-models">
                    {shares.map((m) => (
                      <li key={m.model}>
                        <span className="ov-model-name">{m.model || dash}</span>
                        <span className="ov-model-pct">{pct(m.share)}</span>
                        <span className="quota-bar" aria-hidden="true">
                          <span style={{ width: pct(m.share) }} />
                        </span>
                      </li>
                    ))}
                    {otherShare > 0 && (
                      <li>
                        <span className="ov-model-name">{t('otherModels')}</span>
                        <span className="ov-model-pct">{pct(otherShare)}</span>
                        <span className="quota-bar" aria-hidden="true">
                          <span style={{ width: pct(otherShare) }} />
                        </span>
                      </li>
                    )}
                  </ul>
                </section>
              )}
            </div>
          </div>
          {stats && (
            <dl className="ov-foot">
              <Stat name={t('colTurns')} value={String(stats.turns)} />
              <Stat name={t('colToolCalls')} value={String(stats.toolCalls)} />
              <Stat
                name={t('colFolders')}
                value={stats.folders === null ? dash : String(stats.folders)}
              />
              <Stat
                name={t('cacheHitRate')}
                value={stats.cacheHitRate === null ? dash : pct(stats.cacheHitRate)}
              />
              <Stat
                name={t('tokPerSec')}
                value={stats.tokPerSec === null ? dash : stats.tokPerSec.toFixed(1)}
              />
            </dl>
          )}
        </>
      )}
    </section>
  )
}

function Stat({ name, value }: { name: string; value: string }): React.JSX.Element {
  return (
    <div className="ov-stat">
      <dt>{name}</dt>
      <dd>{value}</dd>
    </div>
  )
}
