import { useEffect, useState } from 'react'
import type { AgyApi } from '../../../shared/ipc-contract'
import type { HostState } from '../host-store'
import { useI18n } from '../i18n'

const CHANGELOG_MAX_LINES = 2000

/** App and agy versions, the agy binary in use, and agy's own changelog on request. */
export function AboutSection({ api, host }: { api: AgyApi; host: HostState }): React.JSX.Element {
  const { t } = useI18n()
  const [app, setApp] = useState<{ appVersion: string; agyPath: string } | null>(null)
  const [log, setLog] = useState<string | null>(null)
  const [loadingLog, setLoadingLog] = useState(false)

  const info = host.agent.info

  useEffect(() => {
    let live = true
    api.appInfo().then(
      (a) => live && setApp(a),
      () => {}
    )
    return () => {
      live = false
    }
  }, [api, info])

  const rows: [string, string][] = [
    [t('appVersion'), app?.appVersion || '—'],
    [t('agyVersion'), info?.version ?? '—'],
    [t('agyPath'), app?.agyPath || '—']
  ]

  return (
    <div className="settings-section">
      <h2>{t('secAbout')}</h2>
      {rows.map(([k, v]) => (
        <div className="settings-row" key={k}>
          <span className="settings-label">{k}</span>
          <span className="mono-cell">{v}</span>
        </div>
      ))}
      <div className="settings-actions">
        {log === null ? (
          <button
            type="button"
            className="btn"
            disabled={loadingLog}
            onClick={() => {
              setLoadingLog(true)
              api.agyChangelog().then(
                (text) => setLog(text.split('\n').slice(0, CHANGELOG_MAX_LINES).join('\n')),
                () => setLog('')
              )
            }}
          >
            {t('showChangelog')}
          </button>
        ) : (
          <pre className="raw-output changelog">{log || t('queryFailed')}</pre>
        )}
      </div>
    </div>
  )
}
