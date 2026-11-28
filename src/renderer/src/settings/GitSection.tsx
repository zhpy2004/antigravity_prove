import { useState } from 'react'
import type { AgyApi } from '../../../shared/ipc-contract'
import type { HostState } from '../host-store'
import { useI18n } from '../i18n'

/** Same rule the settings file applies (anything else is silently reset), plus git ref basics. */
const validPrefix = (v: string): boolean =>
  /^[A-Za-z0-9._-]{1,30}$/.test(v) &&
  !/^[.-]/.test(v) &&
  !v.includes('..') &&
  !/(\.lock|\.)$/.test(v)

/** Git preferences: branch prefix for worktree branches, and where worktrees are made. */
export function GitSection({ host, api }: { host: HostState; api: AgyApi }): React.JSX.Element {
  const { t } = useI18n()
  const { git } = host.settings
  const [error, setError] = useState<string | null>(null)
  // Only the changed key is sent: the host merges it into what is stored, so a stale
  // snapshot here can never overwrite other git settings (e.g. the per-repo switches).
  const save = (p: Partial<typeof git>): void => {
    setError(null)
    host.updateSettings({ git: p }).catch((e: unknown) => {
      setError(e instanceof Error ? e.message : String(e))
      setPrefix(host.settings.git.branchPrefix)
    })
  }
  // Typed text is kept locally: the saved value comes back asynchronously.
  const [prefix, setPrefix] = useState(git.branchPrefix)
  const [invalid, setInvalid] = useState(false)
  const custom = git.worktreeRoot !== null

  const pickCustom = async (): Promise<void> => {
    const picked = await api.pickFolder()
    if (picked) save({ worktreeRoot: picked })
  }

  return (
    <>
      <h3>{t('secGit')}</h3>
      <label className="settings-row">
        <span className="settings-label">{t('branchPrefix')}</span>
        <input
          type="text"
          className="settings-input"
          aria-label={t('branchPrefix')}
          spellCheck={false}
          value={prefix}
          aria-invalid={invalid}
          onChange={(e) => {
            setPrefix(e.target.value)
            setInvalid(false)
          }}
          onBlur={() => {
            if (prefix === git.branchPrefix) return
            if (!validPrefix(prefix)) setInvalid(true)
            else save({ branchPrefix: prefix })
          }}
        />
      </label>
      {invalid && (
        <p className="composer-error" role="alert">
          {t('branchPrefixInvalid')}
        </p>
      )}
      {error && (
        <p className="composer-error" role="alert">
          {error}
        </p>
      )}
      <label className="settings-row">
        <span className="settings-label">{t('worktreeLocation')}</span>
        <select
          aria-label={t('worktreeLocation')}
          value={custom ? 'custom' : 'project'}
          onChange={(e) => {
            if (e.target.value === 'project') save({ worktreeRoot: null })
            else void pickCustom()
          }}
        >
          <option value="project">{t('worktreeInProject')}</option>
          <option value="custom">{t('worktreeCustom')}</option>
        </select>
      </label>
      {custom && (
        <div className="settings-row">
          <span className="settings-path" title={git.worktreeRoot ?? undefined}>
            <bdi>{git.worktreeRoot}</bdi>
          </span>
          <button type="button" className="settings-button" onClick={() => void pickCustom()}>
            {t('worktreeCustomPick')}
          </button>
        </div>
      )}
      <p className="settings-note">{t('worktreeIncludeNote')}</p>
    </>
  )
}
