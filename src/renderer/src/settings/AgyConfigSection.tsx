import { useEffect } from 'react'
import { parseConfig, type AgyCliCommand, type AgyCliResult } from '../../../shared/agy-cli-data'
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
  showThinking: ['cfgShowThinking', 'cfgShowThinkingDesc'],
  sharedServer: ['cfgSharedServer', 'cfgSharedServerDesc'],
  agentViewOnStart: ['cfgAgentViewOnStart', 'cfgAgentViewOnStartDesc'],
  hideActiveItems: ['cfgHideActiveItems', 'cfgHideActiveItemsDesc'],
  pickerGrouping: ['cfgPickerGrouping', 'cfgPickerGroupingDesc'],
  verbosity: ['cfgVerbosity', 'cfgVerbosityDesc'],
  contextWindow: ['cfgContextWindow', 'cfgContextWindowDesc']
}
const KNOWN_VALUES: Record<string, MessageKey> = {
  'request-review': 'cfgValRequestReview'
}
const COMMANDS: AgyCliCommand[] = ['config', 'permissions', 'hooks']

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
  /** What to show while a query has no usable answer: still asking, or why it failed. */
  const notReady = (r: AgyCliResult | undefined): string =>
    !r
      ? t('querying')
      : !r.ok && r.reason === 'logged-out'
        ? t('loggedOutBody')
        : (!r.ok && r.text) || t('queryFailed')

  return (
    <div className="settings-section">
      <div className="settings-section-head">
        <h2>{t('secAgy')}</h2>
        <button
          type="button"
          className="btn"
          onClick={() => {
            for (const c of COMMANDS) void refreshCli(c, true)
          }}
        >
          {t('refresh')}
        </button>
      </div>
      <p className="settings-note">{t('agyConfigNote')}</p>
      {!config && <pre className="raw-output">{notReady(cli.config)}</pre>}
      {config && (
        <table className="stats-table" aria-label={t('secAgy')}>
          <tbody>
            {known.map((k) => {
              const val = show(config[k])
              const valLabel = KNOWN_VALUES[val]
              return (
                <tr key={k}>
                  <td>
                    <div>{t(KNOWN[k][0])}</div>
                    <div className="settings-note">{t(KNOWN[k][1])}</div>
                  </td>
                  <td className="mono-cell">
                    {val}
                    {valLabel && <div className="settings-note">{t(valLabel)}</div>}
                  </td>
                </tr>
              )
            })}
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
      <p className="settings-note">
        {scopes ? scopes.join(', ') || '—' : notReady(cli.permissions)}
      </p>

      <h3>{t('hooks')}</h3>
      <p className="settings-note">
        {hooks === null
          ? notReady(cli.hooks)
          : hooks.length === 0
            ? t('noHooks')
            : hooks.map((h) => JSON.stringify(h)).join('\n')}
      </p>
    </div>
  )
}
