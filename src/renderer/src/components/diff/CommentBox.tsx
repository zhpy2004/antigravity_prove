import { memo, useEffect, useRef, useState } from 'react'
import type { ReviewComment } from '../../../../shared/git-types'
import { rangeLabel, requestSubmitComments, type CommentActions } from '../../comments-store'
import { useI18n } from '../../i18n'
import { Icon } from '../Icon'

/**
 * Text box for one comment. Enter saves, Shift+Enter adds a line, Esc cancels;
 * Ctrl+Enter saves and sends every pending comment now.
 */
export function CommentBox({
  label,
  initial = '',
  onSave,
  onCancel,
  onSaveAndSend
}: {
  label: string
  initial?: string
  onSave(body: string): void
  onCancel(): void
  onSaveAndSend(body: string): void
}): React.JSX.Element {
  const { t } = useI18n()
  const [body, setBody] = useState(initial)
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  }, [])
  const text = body.trim()
  return (
    <div className="dp-comment-box">
      <div className="dp-comment-label">{label}</div>
      <textarea
        ref={ref}
        aria-label={t('commentText')}
        placeholder={t('commentPlaceholder')}
        rows={2}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            onCancel()
          } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault()
            e.stopPropagation()
            if (text) onSaveAndSend(text)
          } else if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            if (text) onSave(text)
          }
        }}
      />
      <div className="dp-comment-actions">
        <button type="button" className="dp-comment-btn" onClick={onCancel}>
          {t('commentCancel')}
        </button>
        <button
          type="button"
          className="dp-comment-btn primary"
          disabled={!text}
          onClick={() => onSave(text)}
        >
          {t('commentSave')}
        </button>
      </div>
    </div>
  )
}

/** A saved comment: its text, edit and delete; editing swaps in the text box. */
export const CommentCard = memo(function CommentCard({
  comment,
  actions,
  showPath = false
}: {
  comment: ReviewComment
  /** Name the file too (for comments listed away from their file). */
  showPath?: boolean
  actions: Pick<CommentActions, 'update' | 'remove'> & { sessionId: string }
}): React.JSX.Element {
  const { t } = useI18n()
  const [editing, setEditing] = useState(false)
  const range = rangeLabel(t, comment.startLine, comment.endLine)
  const label = showPath ? `${comment.path}:${range}` : range
  if (editing)
    return (
      <CommentBox
        label={label}
        initial={comment.body}
        onSave={(b) => {
          actions.update(comment.id, b)
          setEditing(false)
        }}
        onSaveAndSend={(b) => {
          actions.update(comment.id, b)
          setEditing(false)
          requestSubmitComments(actions.sessionId)
        }}
        onCancel={() => setEditing(false)}
      />
    )
  return (
    <div className={`dp-comment${comment.outdated ? ' outdated' : ''}`} data-comment={comment.id}>
      <div className="dp-comment-label">
        {label}
        {comment.outdated && <span className="dp-comment-tag">{t('commentOutdated')}</span>}
      </div>
      <div className="dp-comment-body">{comment.body}</div>
      <div className="dp-comment-tools">
        <button
          type="button"
          className="icon-button"
          aria-label={t('commentEdit')}
          title={t('commentEdit')}
          onClick={() => setEditing(true)}
        >
          <Icon name="pencil" size={13} />
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label={t('commentDelete')}
          title={t('commentDelete')}
          onClick={() => actions.remove(comment.id)}
        >
          <Icon name="x" size={13} />
        </button>
      </div>
    </div>
  )
})
