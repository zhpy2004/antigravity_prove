import { useEffect, useRef } from 'react'
import type { AgyApi } from '../../../shared/ipc-contract'
import type { SessionView, TranscriptItem } from '../../../shared/types'
import type { ViewMode } from '../store'
import { AskCard } from './AskCard'
import { Markdown } from './Markdown'
import { PermissionCard } from './PermissionCard'
import { ToolRow } from './ToolRow'

function Item({
  item,
  mode,
  sessionId,
  api
}: {
  item: TranscriptItem
  mode: ViewMode
  sessionId: string
  api: AgyApi
}): React.JSX.Element | null {
  switch (item.type) {
    case 'user':
      return <div className="msg user">{item.text}</div>
    case 'agent':
      return (
        <div className="msg agent">
          <Markdown text={item.text} />
        </div>
      )
    case 'thought':
      return mode === 'normal' ? null : <div className="msg thought">{item.text}</div>
    case 'tool':
      return <ToolRow item={item} mode={mode} />
    case 'permission':
      return <PermissionCard item={item} sessionId={sessionId} api={api} />
    case 'ask':
      return <AskCard item={item} sessionId={sessionId} api={api} />
    case 'notice':
      return <div className="notice">{item.text}</div>
  }
}

export function Chat({
  view,
  mode,
  api
}: {
  view: SessionView
  mode: ViewMode
  api: AgyApi
}): React.JSX.Element {
  const endRef = useRef<HTMLDivElement>(null)
  const count = view.items.length
  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'end' })
  }, [count])

  return (
    <div className="chat" role="log" aria-live="polite">
      {view.items.map((item) => (
        <Item key={item.id} item={item} mode={mode} sessionId={view.sessionId} api={api} />
      ))}
      {view.running && (
        <div className="working" aria-label="Working">
          Working…
        </div>
      )}
      {view.exited && (
        <div className="card exited">
          <span>Agent exited</span>
          <button type="button" className="primary" onClick={() => void api.restartAgent()}>
            Restart
          </button>
        </div>
      )}
      <div ref={endRef} />
    </div>
  )
}
