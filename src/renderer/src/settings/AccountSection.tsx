import { useEffect, useState } from 'react'
import { parseCredits } from '../../../shared/agy-cli-data'
import type { AgyApi } from '../../../shared/ipc-contract'
import type { HostState } from '../host-store'
import { useI18n } from '../i18n'
import { ConfirmDialog } from '../components/ConfirmDialog'

type Pending = { kind: 'logout' } | { kind: 'google' } | null

/** The one login agy can run interactively for a client app (`agy acp --login`). */
const GOOGLE = 'oauth-personal'
const LOGIN_TEXT = {
  waiting: 'loginWaiting',
  done: 'loginDone',
  failed: 'loginFailed',
  timeout: 'loginTimeout'
} as const

/**
 * Login method, plan and AI credits, all from agy's own interfaces. Log out / switch act on
 * agy for the whole machine, so both go through a confirmation first.
 */
export function AccountSection({
  api,
  host,
  startLogin = false,
  onLoginShown
}: {
  api: AgyApi
  host: HostState
  /** Opened from the logged-out banner's "Log in": go straight to the Google login step. */
  startLogin?: boolean
  /** Told once the login step was opened, so it isn't opened again on the next visit. */
  onLoginShown?: () => void
}): React.JSX.Element {
  const { t } = useI18n()
  const [selected, setSelected] = useState<string | null>(null)
  const [pending, setPending] = useState<Pending>(() => (startLogin ? { kind: 'google' } : null))
  useEffect(() => {
    if (startLogin) onLoginShown?.()
  }, [startLogin, onLoginShown])
  const [error, setError] = useState<string | null>(null)
  const { refreshCli } = host

  useEffect(() => {
    let live = true
    api.authSelected().then(
      (v) => live && setSelected(v),
      () => {}
    )
    void refreshCli('credits', false)
    return () => {
      live = false
    }
  }, [api, refreshCli])

  const info = host.agent.info
  const tier = host.settings.lastTier
  const credits = host.cli.credits?.ok ? parseCredits(host.cli.credits.data) : null

  const run = async (fn: () => Promise<void>): Promise<void> => {
    setPending(null)
    setError(null)
    try {
      await fn()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  return (
    <div className="settings-section">
      <h2>{t('secAccount')}</h2>
      {error && (
        <p className="composer-error" role="alert">
          {error}
        </p>
      )}

      <h3>{t('loginMethods')}</h3>
      {host.login && (
        <p className="settings-note login-status" role="status">
          {t(LOGIN_TEXT[host.login])}
        </p>
      )}
      <ul className="auth-list" aria-label={t('loginMethods')}>
        {(info?.authMethods ?? []).map((m) => (
          <li key={m.id} className="settings-row">
            <span className="auth-text">
              <span className="auth-name">{m.name}</span>
              {m.description && <span className="settings-note">{m.description}</span>}
            </span>
            {m.id === selected && !host.agent.loggedOut ? (
              <span className="badge">{t('current')}</span>
            ) : m.id === GOOGLE ? (
              <button
                type="button"
                className="btn"
                aria-label={`${t('useThis')}: ${m.name}`}
                disabled={host.login === 'waiting'}
                onClick={() => setPending({ kind: 'google' })}
              >
                {t('useThis')}
              </button>
            ) : (
              <span className="settings-note">{t('setUpInCli')}</span>
            )}
          </li>
        ))}
      </ul>

      <h3>{t('tier')}</h3>
      {tier ? (
        <div className="settings-row">
          <span className="auth-text">
            <span className="auth-name">{tier.name}</span>
            <span className="settings-note">
              {t('seenAt', { time: new Date(tier.seenAt).toLocaleString() })}
            </span>
          </span>
          {tier.upgradeUri && (
            <button
              type="button"
              className="btn"
              onClick={() => void run(() => api.openExternal(tier.upgradeUri!))}
            >
              {t('upgrade')}
            </button>
          )}
        </div>
      ) : (
        <p className="settings-note">{t('tierAfterSession')}</p>
      )}

      <div className="settings-row">
        <span className="settings-label">{t('aiCredits')}</span>
        <span aria-label={t('aiCredits')}>{credits ? String(credits.remaining) : '—'}</span>
      </div>
      <p className="settings-note">{t('noEmail')}</p>

      {info?.canLogout && (
        <div className="settings-actions">
          <button
            type="button"
            className="btn danger"
            onClick={() => setPending({ kind: 'logout' })}
          >
            {t('logOut')}
          </button>
        </div>
      )}

      {pending?.kind === 'logout' && (
        <ConfirmDialog
          title={t('logOut')}
          message={t('logoutConfirm')}
          confirmLabel={t('logOut')}
          cancelLabel={t('cancel')}
          danger
          onCancel={() => setPending(null)}
          onConfirm={() => void run(() => api.logout())}
        />
      )}
      {pending?.kind === 'google' && (
        <ConfirmDialog
          title={t('googleLoginTitle')}
          message={t('googleLoginConfirm')}
          confirmLabel={t('openLoginWindow')}
          cancelLabel={t('cancel')}
          onCancel={() => setPending(null)}
          onConfirm={() => void run(() => api.loginWithGoogle())}
        />
      )}
    </div>
  )
}
