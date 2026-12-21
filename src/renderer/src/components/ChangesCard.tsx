import type { ChangesSummary, PrInfo } from '../../../shared/git-types'
import type { AgyApi } from '../../../shared/ipc-contract'
import type { SessionView } from '../../../shared/types'
import { useI18n } from '../i18n'
import { prLabel } from '../pr-label'
import { Icon } from './Icon'
import { RailCard } from './RailCards'

const MAX_ROWS = 20

/** What the session changed in git: +N -M (opens the diff) and the first files. */
export function ChangesCard({
  summary,
  onOpenDiff,
  pr,
  api,
  open,
  onToggle
}: {
  view: SessionView
  summary: ChangesSummary | null
  onOpenDiff(path?: string): void
  /** The PR bound to the session's branch; needs `api` to open it. */
  pr?: PrInfo | null
  api?: AgyApi
  open?: boolean
  onToggle?: () => void
}): React.JSX.Element {
  const { t } = useI18n()
  const hasChanges = summary?.repo.kind === 'repo' && summary.files.length > 0
  const totals = hasChanges ? (
    <button
      type="button"
      className="changes-totals"
      aria-label={t('openDiffTotals', { add: summary.additions, del: summary.deletions })}
      onClick={() => onOpenDiff()}
    >
      <span className="add">+{summary.additions}</span>
      <span className="del">-{summary.deletions}</span>
    </button>
  ) : undefined

  let body: React.ReactNode = null
  if (summary) {
    if (summary.repo.kind === 'no_git') body = <div className="rail-empty">{t('noGit')}</div>
    else if (summary.repo.kind === 'not_repo')
      body = <div className="rail-empty">{t('notRepo')}</div>
    else if (summary.files.length === 0) body = <div className="rail-empty">{t('noChanges')}</div>
    else {
      const shown = summary.files.slice(0, MAX_ROWS)
      const more = summary.files.length - shown.length
      body = (
        <>
          <ul className="rail-files">
            {shown.map((f) => (
              <li key={f.path} title={f.path}>
                <button type="button" className="change-row" onClick={() => onOpenDiff(f.path)}>
                  <span className={`change-status s-${f.status}`}>{f.status}</span>
                  <span className="file-name">{f.path}</span>
                </button>
              </li>
            ))}
          </ul>
          {more > 0 && <div className="rail-empty">{t('moreFiles', { count: more })}</div>}
        </>
      )
    }
  }
  return (
    <RailCard title={t('changes')} aside={totals} open={open} onToggle={onToggle}>
      {body}
      {pr && (
        <div className="changes-pr">
          <span>{prLabel(pr, t)}</span>
          <button
            type="button"
            className="diff-link"
            aria-label={t('prOpenOnGithub', { n: pr.number })}
            title={pr.url}
            onClick={() => void api?.openExternal(pr.url)}
          >
            <Icon name="external" size={12} />
          </button>
        </div>
      )}
    </RailCard>
  )
}
