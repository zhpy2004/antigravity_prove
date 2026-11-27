import { useCallback, useEffect, useState } from 'react'
import { parseUsage } from '../../../shared/agy-cli-data'
import type { AgyApi } from '../../../shared/ipc-contract'
import { summarizeUsage, type UsageSummary } from '../../../shared/usage-summary'
import type { HostState } from '../host-store'
import { useI18n, type Translate } from '../i18n'
import { formatUntil } from '../time'

const REFRESH_MS = 5 * 60_000
const STATS_DAYS = 7

/** Total time of turns: "45s" / "1m 30s" / "2h 5m". */
function formatTotal(ms: number, t: Translate): string {
  const s = Math.round(ms / 1000)
  if (s < 60) return t('seconds', { s })
  if (s < 3600) return t('minutesSeconds', { m: Math.floor(s / 60), s: s % 60 })
  return t('durHM', { h: Math.floor(s / 3600), m: Math.floor((s % 3600) / 60) })
}

/**
 * Quota from agy's own `/usage` (official, no quota spent) plus the app's turn log. Nothing
 * here is estimated: buckets agy doesn't report are not shown.
 */
export function UsageSection({ api, host }: { api: AgyApi; host: HostState }): React.JSX.Element {
  const { t } = useI18n()
  const { refreshCli } = host
  const [stats, setStats] = useState<UsageSummary | null>(null)

  const loadStats = useCallback(() => {
    api.usageLog(STATS_DAYS).then(
      (entries) => setStats(summarizeUsage(entries, Date.now())),
      () => setStats({ days: [], models: [] })
    )
  }, [api])

  useEffect(() => {
    void refreshCli('usage', false)
    loadStats()
    const timer = setInterval(() => void refreshCli('usage', true), REFRESH_MS)
    return () => clearInterval(timer)
  }, [refreshCli, loadStats])

  const result = host.cli.usage
  const usage = result?.ok ? parseUsage(result.data) : null
  // Count down from when agy answered (refreshed every 5 minutes), not from render time.
  const now = result?.fetchedAt ?? 0

  return (
    <div className="settings-section">
      <div className="settings-section-head">
        <h2>{t('secUsage')}</h2>
        <button
          type="button"
          className="btn"
          onClick={() => {
            void refreshCli('usage', true)
            loadStats()
          }}
        >
          {t('refresh')}
        </button>
      </div>

      {!result && <p className="settings-note">{t('querying')}</p>}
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
          {g.buckets.map((b) => {
            const pct = Math.round(b.remaining * 100)
            return (
              <div className="quota-bucket" key={b.id || b.name}>
                <div className="quota-line">
                  <span>{b.name}</span>
                  <span className={pct === 0 ? 'quota-pct empty' : 'quota-pct'}>{pct}%</span>
                </div>
                <div
                  className={`quota-bar${pct === 0 ? ' empty' : pct < 20 ? ' low' : ''}`}
                  role="progressbar"
                  aria-label={b.name}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={pct}
                >
                  <span style={{ width: `${pct}%` }} />
                </div>
                <div className="settings-note">
                  {b.resetAt
                    ? t('resetsIn', {
                        time: formatUntil(Date.parse(b.resetAt) - now, t),
                        at: new Date(b.resetAt).toLocaleString()
                      })
                    : t('notStarted')}
                </div>
                {b.description && <p className="settings-note">{b.description}</p>}
              </div>
            )
          })}
        </section>
      ))}

      <h3>{t('localStats')}</h3>
      {stats && stats.days.length === 0 && <p className="settings-note">{t('noUsageYet')}</p>}
      {stats && stats.days.length > 0 && (
        <>
          <table className="stats-table" aria-label={t('byDay')}>
            <thead>
              <tr>
                <th>{t('colDay')}</th>
                <th>{t('colTurns')}</th>
                <th>{t('colTime')}</th>
                <th>{t('colQuotaErrors')}</th>
              </tr>
            </thead>
            <tbody>
              {stats.days.map((d) => (
                <tr key={d.day}>
                  <td>{d.day}</td>
                  <td>{d.turns}</td>
                  <td>{formatTotal(d.durationMs, t)}</td>
                  <td>{d.quotaErrors}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <table className="stats-table" aria-label={t('byModel')}>
            <thead>
              <tr>
                <th>{t('model')}</th>
                <th>{t('colTurns')}</th>
                <th>{t('colTime')}</th>
              </tr>
            </thead>
            <tbody>
              {stats.models.map((m) => (
                <tr key={m.model}>
                  <td>{m.model || t('unknownModel')}</td>
                  <td>{m.turns}</td>
                  <td>{formatTotal(m.durationMs, t)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  )
}
