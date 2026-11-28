import { useState } from 'react'
import type { AgyApi } from '../../../shared/ipc-contract'
import type { Attachment, QueuedPrompt } from '../../../shared/types'
import { splitReviewComments } from '../../../shared/review-comments'
import { Icon } from './Icon'
import { useI18n } from '../i18n'

export function QueueList({
  sessionId,
  items,
  api,
  onEdit,
  running = true
}: {
  sessionId: string
  items: QueuedPrompt[]
  api: AgyApi
  /** Not running with items queued means the agent is gone: they go out once it is back. */
  running?: boolean
  /** Puts a queued message back in the composer: its text and any attachments. */
  onEdit?: (text: string, attachments?: Attachment[]) => void
}): React.JSX.Element | null {
  const { t } = useI18n()
  const [dragId, setDragId] = useState<string | null>(null)
  if (items.length === 0) return null
  return (
    <div className="queue">
      <div className="queue-head">
        {t(running ? 'queuedWhileRunning' : 'queuedWhileGone', { count: items.length })}
      </div>
      <ul className="queue-list" aria-label={t('queuedMessages')}>
        {items.map((q, index) => {
          // A queued message may carry a review-comments block: show its count, not the raw XML.
          const split = splitReviewComments(q.text)
          const n = split?.comments.length ?? 0
          const shown =
            n > 0
              ? `${t(n === 1 ? 'fileCommentsOne' : 'fileComments', { n })}${split!.rest.trim() ? ` + ${split!.rest.trim()}` : ''}`
              : q.text
          return (
            <li
              key={q.id}
              className="queue-row"
              data-testid="queue-row"
              draggable
              onDragStart={(e) => {
                setDragId(q.id)
                e.dataTransfer?.setData('text/plain', q.id)
              }}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                const id = dragId ?? e.dataTransfer?.getData('text/plain')
                setDragId(null)
                if (id && id !== q.id) void api.queueOp({ kind: 'move', id, toIndex: index })
              }}
            >
              <Icon name="grip" size={14} />
              <span className="queue-text" title={shown}>
                {shown}
              </span>
              {q.attachments?.length ? (
                <span
                  className="queue-att"
                  aria-label={t('attachmentCount', { count: q.attachments.length })}
                >
                  <Icon name="paperclip" size={12} />
                  {q.attachments.length}
                </span>
              ) : null}
              <span className="queue-actions">
                {/* Editing would drop the comment block (comments live outside the composer text). */}
                {n === 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      onEdit?.(q.text, q.attachments)
                      void api.queueOp({ kind: 'remove', id: q.id })
                    }}
                  >
                    {t('editInComposer')}
                  </button>
                )}
                <button type="button" onClick={() => void api.sendNow(sessionId, q.id)}>
                  {t('sendNow')}
                </button>
                <button
                  type="button"
                  onClick={() => void api.queueOp({ kind: 'remove', id: q.id })}
                >
                  {t('remove')}
                </button>
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
