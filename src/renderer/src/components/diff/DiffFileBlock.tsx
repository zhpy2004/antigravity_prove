import type { DiffFile, FileStat } from '../../../../shared/git-types'
import { useI18n } from '../../i18n'
import { Icon } from '../Icon'
import { DiffLines } from './DiffLines'

/** One file in the pane: a header button (expand / collapse) and, when open, its lines. */
export function DiffFileBlock({
  stat,
  file,
  expanded,
  big,
  onToggle
}: {
  stat: FileStat
  file?: DiffFile
  expanded: boolean
  /** Too large to open by default. */
  big: boolean
  onToggle(): void
}): React.JSX.Element {
  const { t } = useI18n()
  const binary = stat.binary || !!file?.binary
  const hasLines = !!file && file.hunks.length > 0
  let body: React.ReactNode = null
  if (expanded) {
    if (stat.skipped) body = <div className="diff-note">{t('fileNotExpanded')}</div>
    else if (binary) body = <div className="diff-note">{t('binaryFile')}</div>
    else if (file?.submodule) body = <div className="diff-note">{t('submoduleFile')}</div>
    else if (hasLines) body = <DiffLines file={file} />
  } else if (big) {
    body = (
      <button type="button" className="diff-note diff-big" onClick={onToggle}>
        {t('bigFile')}
      </button>
    )
  }
  return (
    <section className="diff-file" data-path={stat.path}>
      <button
        type="button"
        className="diff-file-head"
        aria-expanded={expanded}
        title={stat.oldPath ? `${stat.oldPath} → ${stat.path}` : stat.path}
        onClick={onToggle}
      >
        <Icon name={expanded ? 'chevronDown' : 'chevronRight'} size={12} />
        <span className={`change-status s-${stat.status}`}>{stat.status}</span>
        <span className="file-name">{stat.path}</span>
        {!binary && (
          <span className="diff-file-counts">
            <span className="add">+{stat.additions}</span>
            <span className="del">-{stat.deletions}</span>
          </span>
        )}
      </button>
      {body}
    </section>
  )
}
