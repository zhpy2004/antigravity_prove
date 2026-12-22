import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { parseUsage, type UsageBucket } from '../../../shared/agy-cli-data'
import type { AgyApi } from '../../../shared/ipc-contract'
import { computeUsageStats, dailyTurns, type RangeDays } from '../../../shared/usage-stats'
import { trendSeries, type UsageSnapshot } from '../../../shared/usage-snapshot'
import type { UsageEntry } from '../../../shared/usage-summary'
import { DailyBars, Heatmap, RangeToggle, TrendChart } from '../components/charts'
import { Icon } from '../components/Icon'
import type { HostState } from '../host-store'
import { useI18n, type Translate } from '../i18n'
import { formatClockHHMM, formatUntil } from '../time'

const REFRESH_MS = 5 * 60_000
const STALE_MS = 60_000
const TREND_DAYS = 7
const DAY_MS = 86_400_000

function windowName(b: UsageBucket, t: Translate): string {
  return b.window === '5h' ? t('window5h') : b.window === 'weekly' ? t('windowWeekly') : b.name
}

interface Loaded {
  entries: UsageEntry[]
  snaps: UsageSnapshot[]
  now: number
}

/**
 * Quota from agy's own `/usage` (official, no quota spent), the quota trend from the app's own
 * snapshots of it, and the turn log. Nothing here is estimated: windows agy doesn't report are
 * not shown.
 */
export function UsageSection({ api, host }: { api: AgyApi; host: HostState }): React.JSX.Element {
  const { t } = useI18n()
  const { refreshQuota, quotaRefresh } = host
  const [data, setData] = useState<Loaded | null>(null)
  const [range, setRange] = useState<RangeDays>(30)

  // Only the latest load may apply its result: an older one resolving late must not overwrite it.
  const loadSeq = useRef(0)
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])
  const loadStats = useCallback(() => {
    const seq = ++loadSeq.current
    // Either source failing leaves its part empty; the other still renders.
    Promise.all([
      api.usageLog(365).catch((): UsageEntry[] => []),
      api.usageSnapshots(TREND_DAYS).catch((): UsageSnapshot[] => [])
    ]).then(([entries, snaps]) => {
      if (mountedRef.current && seq === loadSeq.current)
        setData({ entries, snaps, now: Date.now() })
    })
  }, [api])

  const runRefresh = useCallback(
    async (force = true): Promise<void> => {
      await refreshQuota(force)
      if (mountedRef.current) loadStats()
    },
    [refreshQuota, loadStats]
  )
  const runRefreshRef = useRef(runRefresh)
  useEffect(() => {
    runRefreshRef.current = runRefresh
  })
  const usageRef = useRef(host.cli.usage)
  useEffect(() => {
    usageRef.current = host.cli.usage
  })

  useEffect(() => {
    loadStats()
    const current = usageRef.current
    if (!current?.ok || Date.now() - current.fetchedAt >= STALE_MS) {
      void runRefreshRef.current(false)
    }
    const timer = setInterval(() => void runRefreshRef.current(true), REFRESH_MS)
    return () => clearInterval(timer)
  }, [loadStats])

  const result = host.cli.usage
  const usage = result?.ok ? parseUsage(result.data) : null
  // Count down from when agy answered (refreshed every 5 minutes), not from render time.
  const fetchedAt = result?.fetchedAt ?? 0
  const busy = quotaRefresh.state === 'refreshing'
  const updatedTime =
    result?.ok && Number.isFinite(result.fetchedAt) ? formatClockHHMM(result.fetchedAt) : null
  const showStatus =
    quotaRefresh.state === 'refreshing' || quotaRefresh.state === 'error' || updatedTime !== null
  const statusClass =
    quotaRefresh.state === 'error'
      ? 'catalog-status-bar warn'
      : quotaRefresh.state === 'refreshing'
        ? 'catalog-status-bar info'
        : 'catalog-status-bar ok'

  const heat = useMemo(
    () => (data ? computeUsageStats(data.entries, data.now, range).heat : null),
    [data, range]
  )
  const models = useMemo(
    () => (data ? computeUsageStats(data.entries, data.now, 7).models : []),
    [data]
  )
  const bars = useMemo(() => (data ? dailyTurns(data.entries, data.now, 28) : null), [data])
  // Groups agy lists now, then any only the snapshots remember.
  const groupNames = useMemo(() => {
    const names = (usage?.groups ?? []).map((g) => g.name)
    for (const s of data?.snaps ?? [])
      for (const b of s.buckets) if (!names.includes(b.group)) names.push(b.group)
    return names
  }, [usage, data])

  return (
    <div className="settings-section usage-page">
      <div className="settings-section-head">
        <h2>{t('secUsage')}</h2>
        <button
          type="button"
          className="btn"
          aria-busy={busy}
          disabled={busy}
          onClick={() => void runRefresh(true)}
        >
          {t('refresh')}
        </button>
      </div>

      {showStatus && (
        <div className={statusClass} role="status" aria-live="polite">
          <span className="catalog-status-main">
            {quotaRefresh.state === 'refreshing' ? (
              <>
                <Icon name="refresh" size={13} className="spinning" />
                <span>
                  {updatedTime
                    ? t('quotaRefreshingCached', { time: updatedTime })
                    : t('quotaRefreshing')}
                </span>
              </>
            ) : quotaRefresh.state === 'error' ? (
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
          {quotaRefresh.state === 'error' && (
            <button type="button" className="btn sm quiet" onClick={() => void runRefresh(true)}>
              {t('retry')}
            </button>
          )}
        </div>
      )}

      {!result && quotaRefresh.state === 'idle' && (
        <p className="settings-note">{t('quotaRefreshing')}</p>
      )}
      {result && !result.ok && (
        <div className="settings-note">
          {result.reason === 'no-account-quota' ? (
            <p>{t('noAccountQuota')}</p>
          ) : result.reason === 'logged-out' ? (
            <p>{t('loggedOutBody')}</p>
          ) : result.text ? (
            <pre className="raw-output">{result.text}</pre>
          ) : (
            <p>{t('queryFailed')}</p>
          )}
        </div>
      )}
      {result?.ok && !usage && <pre className="raw-output">{result.text}</pre>}

      {usage?.description && <p className="settings-note">{usage.description}</p>}
      {usage?.groups.map((g) => (
        <section className="quota-group" key={g.name} aria-label={g.name}>
          <h3>{g.name}</h3>
          {g.models.length > 0 && <p className="settings-note">{g.models.join(', ')}</p>}
          <div className="quota-cards">
            {g.buckets.map((b) => {
              const left = Math.round(b.remaining * 100)
              const used = 100 - left
              const cls = ['quota-card']
              if (g.buckets.length === 1) cls.push('single')
              if (used >= 100) cls.push('used-up')
              else if (left < 20) cls.push('low')
              const name = windowName(b, t)
              return (
                <div className={cls.join(' ')} key={b.id || b.window}>
                  <div className="quota-card-head">
                    <span className="quota-window-name">{name}</span>
                    <span className="quota-card-left">{t('remainingPct', { pct: left })}</span>
                  </div>
                  <div
                    className="quota-bar"
                    role="progressbar"
                    aria-label={name}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={used}
                    aria-valuetext={t('usedPct', { pct: used })}
                  >
                    <span style={{ width: `${used}%` }} />
                  </div>
                  <div className="settings-note">
                    {b.resetAt
                      ? t('resetsIn', {
                          time: formatUntil(Date.parse(b.resetAt) - fetchedAt, t),
                          at: new Date(b.resetAt).toLocaleString()
                        })
                      : t('notStarted')}
                  </div>
                  {b.description && <p className="settings-note">{b.description}</p>}
                </div>
              )
            })}
          </div>
        </section>
      ))}

      {data && (
        <>
          <h3 className="usage-h">{t('trend7')}</h3>
          <div className="trend-grid-cards">
            {groupNames.map((name) => {
              const series = trendSeries(data.snaps, name).map((s) => ({
                ...s,
                label:
                  s.label === '5h'
                    ? t('window5h')
                    : s.label === 'weekly'
                      ? t('windowWeekly')
                      : s.label
              }))
              const enough = series.some((s) => s.points.length >= 2)
              return (
                <section
                  className="trend-card"
                  key={name}
                  aria-label={t('trendGroup', { group: name })}
                >
                  <h4>{name}</h4>
                  {enough ? (
                    <TrendChart
                      series={series}
                      from={data.now - TREND_DAYS * DAY_MS}
                      to={data.now}
                      label={name}
                    />
                  ) : (
                    <p className="settings-note">{t('trendCollecting')}</p>
                  )}
                </section>
              )
            })}
          </div>

          {data.entries.length === 0 ? (
            <p className="settings-note">{t('noUsageYet')}</p>
          ) : (
            <>
              <div className="usage-h-row">
                <h3 className="usage-h">{t('heatHeading')}</h3>
                <RangeToggle value={range} onChange={setRange} />
              </div>
              {heat && <Heatmap heat={heat} label={t('heatHeading')} />}

              <h3 className="usage-h">{t('dailyBarsHeading')}</h3>
              {bars && <DailyBars days={bars} />}

              {models.length > 0 && (
                <section aria-label={t('byModel')}>
                  <h3 className="usage-h">{t('modelShare7')}</h3>
                  <ul className="ov-models">
                    {models.map((m) => (
                      <li key={m.model}>
                        <span className="ov-model-name">{m.model || t('unknownModel')}</span>
                        <span className="ov-model-pct">{Math.round(m.share * 100)}%</span>
                        <span className="quota-bar" aria-hidden="true">
                          <span style={{ width: `${Math.round(m.share * 100)}%` }} />
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}
        </>
      )}
    </div>
  )
}
