import { useState } from 'react'
import type { AgyApi } from '../../../shared/ipc-contract'
import type { QueuedPrompt } from '../../../shared/types'
import { Icon } from './Icon'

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
  onEdit?: (text: string) => void
}): React.JSX.Element | null {
  const [dragId, setDragId] = useState<string | null>(null)
  if (items.length === 0) return null
  return (
    <div className="queue">
      <div className="queue-head">
        {`${items.length} queued, sent in order when ${running ? 'this turn ends' : 'the agent is back'}`}
      </div>
      <ul className="queue-list" aria-label="Queued messages">
        {items.map((q, index) => (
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
            <span className="queue-text" title={q.text}>
              {q.text}
            </span>
            <span className="queue-actions">
              <button
                type="button"
                onClick={() => {
                  onEdit?.(q.text)
                  void api.queueOp({ kind: 'remove', id: q.id })
                }}
              >
                Edit in composer
              </button>
              <button type="button" onClick={() => void api.sendNow(sessionId, q.id)}>
                Send now
              </button>
              <button type="button" onClick={() => void api.queueOp({ kind: 'remove', id: q.id })}>
                Remove
              </button>
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
