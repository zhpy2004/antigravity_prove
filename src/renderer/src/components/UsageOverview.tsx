import { useEffect, useId, useMemo, useState } from 'react'
import type { AgyCliResult } from '../../../shared/agy-cli-data'
import type { AgyApi } from '../../../shared/ipc-contract'
import { computeUsageStats, localDay, type RangeDays } from '../../../shared/usage-stats'
import type { UsageEntry } from '../../../shared/usage-summary'
import { useI18n } from '../i18n'
import { Heatmap, RangeToggle } from './charts'
import { Icon } from './Icon'
import { QuotaWindowList, ringStatus } from './QuotaHint'

/** 999 → "999", 12 345 → "12.3K", 4 560 000 → "4.56M". */
// eslint-disable-next-line react-refresh/only-export-components -- a pure helper kept next to its only user
export function formatTokens(n: number): string {
  if (n < 1000) return String(Math.round(n))
  const k = (n / 1000).toFixed(1)
  if (n < 1e6 && k !== '1000.0') return `${k}K`
  return `${(n / 1e6).toFixed(2)}M`
}

const MODELS_SHOWN = 4

/** The welcome-screen card: activity heatmap, headline figure, limits, model shares, footer. */
export function UsageOverview({
  api,
  usage,
  modelName,
  onOpenUsage
}: {
  api: AgyApi
  usage: AgyCliResult | undefined
  modelName: string | undefined
  onOpenUsage?: () => void
}): React.JSX.Element {
  const { t } = useI18n()
  const [range, setRange] = useState<RangeDays>(30)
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
  }, [api, range])

  // The previous range's figures stay on screen until the new log arrives (no height jump).
  const shown = loaded?.range ?? range
  const stats = useMemo(
    () => (loaded ? computeUsageStats(loaded.entries, loaded.now, loaded.range) : null),
    [loaded]
  )
  const limits = ringStatus(usage, modelName)
  const dash = '—'

  const shares = stats ? stats.models.slice(0, MODELS_SHOWN) : []
  const otherShare = stats ? stats.models.slice(MODELS_SHOWN).reduce((a, m) => a + m.share, 0) : 0
  const pct = (share: number): string => `${Math.round(share * 100)}%`

  return (
    <section className="usage-overview" aria-label={t('usageOverview')}>
      <div className="ov-head">
        <h2>
          <Icon name="activity" size={15} />
          {t('usageOverview')}
        </h2>
        <RangeToggle value={range} onChange={setRange} />
      </div>
      {stats && stats.turns === 0 && <p className="ov-empty">{t('overviewEmpty')}</p>}
      {stats && stats.turns > 0 && (
        <>
          <div className="ov-body">
            <div className="ov-left">
              <Heatmap heat={stats.heat} label={t('usageOverview')} />
              <div className="ov-hero">
                <span className="ov-big">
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
                <p className="ov-note">{t('tokensSince', { date: localDay(stats.tokensSince) })}</p>
              )}
            </div>
            <div className="ov-right">
              {limits && usage?.ok && (
                <section className="ov-block" aria-labelledby={limitsId}>
                  <div className="ov-block-head">
                    <h3 id={limitsId}>{t('limits')}</h3>
                    {onOpenUsage && (
                      <button type="button" className="quota-pop-all" onClick={onOpenUsage}>
                        {t('viewAll')}
                      </button>
                    )}
                  </div>
                  <QuotaWindowList buckets={limits.buckets} fetchedAt={usage.fetchedAt} />
                </section>
              )}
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
