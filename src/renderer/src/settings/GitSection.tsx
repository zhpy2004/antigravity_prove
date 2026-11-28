import { useState } from 'react'
import type { AgyApi } from '../../../shared/ipc-contract'
import type { HostState } from '../host-store'
import { useI18n } from '../i18n'

/** Git preferences: branch prefix for worktree branches, and where worktrees are made. */
export function GitSection({ host, api }: { host: HostState; api: AgyApi }): React.JSX.Element {
  const { t } = useI18n()
  const { git } = host.settings
  const save = (p: Partial<typeof git>): void => void host.updateSettings({ git: { ...git, ...p } })
  // Typed text is kept locally: the saved value comes back asynchronously.
  const [prefix, setPrefix] = useState(git.branchPrefix)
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
          onChange={(e) => {
            setPrefix(e.target.value)
            save({ branchPrefix: e.target.value })
          }}
        />
      </label>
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
