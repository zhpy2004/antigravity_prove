import { useState } from 'react'
import type { ReviewComment } from '../../../shared/git-types'
import { useI18n } from '../i18n'

type ParsedComment = Omit<ReviewComment, 'id'>

function Card({ comment }: { comment: ParsedComment }): React.JSX.Element {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const lines =
    comment.endLine > comment.startLine
      ? `${comment.startLine}–${comment.endLine}`
      : `${comment.startLine}`
  return (
    <div className="review-card" data-testid="review-comment-card">
      <div className="review-card-head">
        <span className="review-card-loc">
          {comment.path}:{lines}
        </span>
        {comment.side === 'old' && <span className="review-card-side">{t('commentOldSide')}</span>}
      </div>
      <div className="review-card-body">{comment.body}</div>
      <button
        type="button"
        className="review-card-toggle"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {open ? t('hideCode') : t('showCode')}
      </button>
      {open && <pre className="review-card-code">{comment.code}</pre>}
    </div>
  )
}

export function ReviewCommentCards({ comments }: { comments: ParsedComment[] }): React.JSX.Element {
  return (
    <div className="review-cards">
      {comments.map((c, i) => (
        <Card key={i} comment={c} />
      ))}
    </div>
  )
}
