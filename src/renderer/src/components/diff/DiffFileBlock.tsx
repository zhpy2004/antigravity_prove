import type { DiffFile, FileStat, ReviewComment } from '../../../../shared/git-types'
import type { AgyApi } from '../../../../shared/ipc-contract'
import { useI18n, type MessageKey } from '../../i18n'
import { Icon } from '../Icon'
import { DiffFileMenu } from './DiffFileMenu'
import { CommentCard } from './CommentBox'
import { DiffLines, type LineActions } from './DiffLines'

/** One file in the pane: a header button (expand / collapse), a more menu and, when open, its lines. */
export function DiffFileBlock({
  api,
  sessionId,
  root,
  layout,
  wordHighlight,
  stat,
  file,
  comments,
  outdated,
  actions,
  expanded,
  big,
  active = false,
  activeHunkIndex,
  viewed,
  onToggleViewed,
  onToggle,
  onFail
}: {
  api: AgyApi
  sessionId: string
  /** Repository root, to turn the file's relative path into an absolute one. */
  root: string | undefined
  layout: 'unified' | 'split'
  wordHighlight: boolean
  stat: FileStat
  file?: DiffFile
  /** Comments on this file that still match the diff; outdated ones are listed apart. */
  comments: ReviewComment[]
  outdated: ReviewComment[]
  actions: LineActions
  expanded: boolean
  /** Too large to open by default. */
  big: boolean
  active?: boolean
  activeHunkIndex?: number
  viewed: boolean
  onToggleViewed(): void
  onToggle(): void
  onFail(message: MessageKey): void
}): React.JSX.Element {
  const { t } = useI18n()
  const binary = stat.binary || !!file?.binary
  const hasLines = !!file && file.hunks.length > 0
  const title = stat.oldPath ? `${stat.oldPath} → ${stat.path}` : stat.path
  let body: React.ReactNode = null
  if (expanded) {
    if (stat.skipped) body = <div className="diff-note">{t('fileNotExpanded')}</div>
    else if (binary) body = <div className="diff-note">{t('binaryFile')}</div>
    else if (file?.submodule) body = <div className="diff-note">{t('submoduleFile')}</div>
    else if (hasLines)
      body = (
        <DiffLines
          file={file}
          layout={layout}
          wordHighlight={wordHighlight}
          activeHunkIndex={activeHunkIndex}
          comments={comments}
          actions={actions}
        />
      )
    if (outdated.length > 0)
      body = (
        <>
          <div className="dp-outdated">
            {outdated.map((c) => (
              <CommentCard key={c.id} comment={c} actions={actions} />
            ))}
          </div>
          {body}
        </>
      )
  } else if (big) {
    body = (
      <button type="button" className="diff-note diff-big" onClick={onToggle}>
        {t('bigFile')}
      </button>
    )
  }
  const classes = ['diff-file']
  if (viewed) classes.push('viewed')
  if (active) classes.push('active-file')
  return (
    <section className={classes.join(' ')} data-path={stat.path}>
      <div className="diff-file-bar">
        <button
          type="button"
          className="diff-file-head"
          aria-expanded={expanded}
          title={title}
          onClick={onToggle}
        >
          <Icon name={expanded ? 'chevronDown' : 'chevronRight'} size={12} />
          <span className={`change-status s-${stat.status}`}>{stat.status}</span>
          <span className="file-name">{title}</span>
          {comments.length + outdated.length > 0 && (
            <span className="diff-file-comments">
              {comments.length + outdated.length === 1
                ? t('fileCommentsOne')
                : t('fileComments', { n: comments.length + outdated.length })}
            </span>
          )}
          {!binary && (
            <span className="diff-file-counts">
              <span className="add">+{stat.additions}</span>
              <span className="del">-{stat.deletions}</span>
            </span>
          )}
        </button>
        <label className="viewed-label">
          <input
            type="checkbox"
            checked={viewed}
            aria-label={t('markFileViewed', { path: stat.path })}
            onChange={onToggleViewed}
          />
          <span>{t('diffViewed')}</span>
        </label>
        <DiffFileMenu
          api={api}
          sessionId={sessionId}
          root={root}
          path={stat.path}
          deleted={stat.status === 'D'}
          onFail={onFail}
        />
      </div>
      {body}
    </section>
  )
}
