import { useEffect } from 'react'
import { parseConfig, parseSkills, type AgyCliCommand } from '../../../shared/agy-cli-data'
import type { HostState } from '../host-store'
import { useI18n, type MessageKey } from '../i18n'

/** agy settings worth explaining; anything else is listed under its own name. */
const KNOWN: Record<string, [MessageKey, MessageKey]> = {
  agentMode: ['cfgAgentMode', 'cfgAgentModeDesc'],
  toolPermission: ['cfgToolPermission', 'cfgToolPermissionDesc'],
  artifactReviewPolicy: ['cfgArtifactReview', 'cfgArtifactReviewDesc'],
  notifications: ['cfgNotifications', 'cfgNotificationsDesc'],
  useG1Credits: ['cfgUseCredits', 'cfgUseCreditsDesc'],
  enableTerminalSandbox: ['cfgSandbox', 'cfgSandboxDesc'],
  allowNonWorkspaceAccess: ['cfgOutsideWorkspace', 'cfgOutsideWorkspaceDesc'],
  trustedWorkspaces: ['cfgTrusted', 'cfgTrustedDesc'],
  queuedMessages: ['cfgQueued', 'cfgQueuedDesc'],
  showThinking: ['cfgShowThinking', 'cfgShowThinkingDesc']
}
const COMMANDS: AgyCliCommand[] = ['config', 'permissions', 'hooks', 'skills']

function show(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—'
  if (Array.isArray(v)) return v.length ? v.map(String).join(', ') : '—'
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

/** Read-only view of agy's own settings (from `/config` etc.). This app never writes them. */
export function AgyConfigSection({ host }: { host: HostState }): React.JSX.Element {
  const { t } = useI18n()
  const { refreshCli } = host
  useEffect(() => {
    for (const c of COMMANDS) void refreshCli(c, false)
  }, [refreshCli])

  const { cli } = host
  const config = cli.config?.ok ? parseConfig(cli.config.data) : null
  const known = config ? Object.keys(KNOWN).filter((k) => k in config) : []
  const others = config
    ? Object.keys(config)
        .filter((k) => !(k in KNOWN))
        .sort()
    : []
  const scopes = cli.permissions?.ok
    ? ((cli.permissions.data as { permissions?: { scope?: string }[] })?.permissions ?? [])
        .map((p) => p.scope)
        .filter(Boolean)
    : null
  const hooks = cli.hooks?.ok ? ((cli.hooks.data as { hooks?: unknown[] })?.hooks ?? []) : null
  const skills = cli.skills?.ok ? parseSkills(cli.skills.text) : null

  return (
    <div className="settings-section">
      <h2>{t('secAgy')}</h2>
      <p className="settings-note">{t('agyConfigNote')}</p>
      {!cli.config && <p className="settings-note">{t('querying')}</p>}
      {cli.config && !cli.config.ok && (
        <pre className="raw-output">{cli.config.text || t('queryFailed')}</pre>
      )}
      {config && (
        <table className="stats-table" aria-label={t('secAgy')}>
          <tbody>
            {known.map((k) => (
              <tr key={k}>
                <td>
                  <div>{t(KNOWN[k][0])}</div>
                  <div className="settings-note">{t(KNOWN[k][1])}</div>
                </td>
                <td className="mono-cell">{show(config[k])}</td>
              </tr>
            ))}
            {others.map((k) => (
              <tr key={k}>
                <td>{k}</td>
                <td className="mono-cell">{show(config[k])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h3>{t('permissionScopes')}</h3>
      <p className="settings-note">{scopes ? scopes.join(', ') || '—' : t('querying')}</p>

      <h3>{t('hooks')}</h3>
      <p className="settings-note">
        {hooks === null
          ? t('querying')
          : hooks.length === 0
            ? t('noHooks')
            : hooks.map((h) => JSON.stringify(h)).join('\n')}
      </p>

      <h3>{t('skills')}</h3>
      {skills === null ? (
        <p className="settings-note">{t('querying')}</p>
      ) : (
        <ul className="skill-list" aria-label={t('skills')}>
          {skills.map((s) => (
            <li key={s.name}>
              <span className="auth-name">{s.name}</span>
              <span className="settings-note">{s.description}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
