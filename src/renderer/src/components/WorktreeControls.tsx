import type { BranchList, WorktreeStep } from '../../../shared/git-types'
import { useI18n, type MessageKey } from '../i18n'
import { Icon } from './Icon'

const STEP_TEXT: Record<WorktreeStep, MessageKey> = {
  check: 'worktreeStepCheck',
  exclude: 'worktreeStepExclude',
  add: 'worktreeStepAdd',
  checkout: 'worktreeStepCheckout',
  include: 'worktreeStepInclude',
  done: 'worktreeStepDone'
}

/** The Worktree switch and its source-branch picker, shown only for git repos. */
export function WorktreeControls({
  branches,
  on,
  source,
  disabled,
  onToggle,
  onSource
}: {
  branches: BranchList | null
  on: boolean
  source: string
  disabled: boolean
  onToggle: () => void
  onSource: (branch: string) => void
}): React.JSX.Element {
  const { t } = useI18n()
  const options = branches?.local.includes(source)
    ? branches.local
    : [source, ...(branches?.local ?? [])]
  return (
    <div className="worktree-row">
      <label className="worktree-switch" title={t('worktreeTip')}>
        <input
          type="checkbox"
          role="switch"
          aria-label={t('worktree')}
          checked={on}
          disabled={disabled}
          onChange={onToggle}
        />
        <Icon name="branch" size={14} />
        <span>{t('worktree')}</span>
      </label>
      {on && (
        <select
          className="worktree-source"
          aria-label={t('sourceBranch')}
          value={source}
          disabled={disabled}
          onChange={(e) => onSource(e.target.value)}
        >
          {options.map((b) => (
            <option key={b} value={b}>
              {b}
            </option>
          ))}
        </select>
      )}
    </div>
  )
}

/** Step-by-step progress of the worktree being created, with a Stop button. */
export function WorktreeProgress({
  step,
  truncated,
  onStop
}: {
  step: WorktreeStep | null
  truncated: boolean
  /** Undefined until the worktree id is known (the first progress broadcast). */
  onStop?: () => void
}): React.JSX.Element {
  const { t } = useI18n()
  return (
    <div className="worktree-progress">
      <span role="status" className="worktree-step">
        {step ? t(STEP_TEXT[step]) : t('worktreeStepCheck')}
      </span>
      {truncated && <span className="worktree-note">{t('worktreeTruncated')}</span>}
      <button type="button" className="worktree-stop" disabled={!onStop} onClick={onStop}>
        {t('worktreeStop')}
      </button>
    </div>
  )
}
