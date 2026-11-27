import { useEffect, useRef, useState } from 'react'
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

// The app's own plan / wrap-up / question tools already show as the plan box, recap and
// question card; listing their calls as tool rows is noise (shown in Verbose only).
const isHostTool = (item: TranscriptItem): boolean =>
  item.type === 'tool' && item.name.startsWith('mcp_agyhost_')

export function Chat({
  view,
  mode,
  api,
  onRestart,
  restarting = false
}: {
  view: SessionView
  mode: ViewMode
  api: AgyApi
  onRestart?: () => void
  restarting?: boolean
}): React.JSX.Element {
  const endRef = useRef<HTMLDivElement>(null)
  // Follow new items and text streaming into the last one.
  const last = view.items.at(-1)
  const tail = `${view.items.length}:${last && 'text' in last ? last.text.length : 0}`
  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'end' })
  }, [tail])

  return (
    <div className="chat" role="log" aria-live="polite">
      <div className="column">
        {view.source === 'desktop' && (
          <div className="notice desktop-note" role="note">
            This conversation was created in the Antigravity desktop app. agy only replays its
            title, so its earlier history can&apos;t be shown here.
          </div>
        )}
        {view.items
          .filter((item) => mode === 'verbose' || !isHostTool(item))
          .map((item) => (
            <Item key={item.id} item={item} mode={mode} sessionId={view.sessionId} api={api} />
          ))}
        {view.loading && view.items.length === 0 && (
          <div className="notice" role="status">
            Loading session…
          </div>
        )}
        {view.running && <Working key={view.sessionId} />}
        {view.exited && (
          <div className="card exited">
            <span>Agent exited</span>
            <button
              type="button"
              className="btn primary"
              disabled={restarting}
              onClick={() => (onRestart ? onRestart() : void api.restartAgent())}
            >
              {restarting ? 'Restarting…' : 'Restart'}
            </button>
          </div>
        )}
        <div ref={endRef} />
      </div>
    </div>
  )
}

/** "Working… 12s": the counter starts when the indicator appears (one per turn). */
function Working(): React.JSX.Element {
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const start = Date.now()
    const t = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000)
    return () => clearInterval(t)
  }, [])
  return (
    <div className="working" aria-label="Working">
      {seconds > 0 ? `Working… ${formatElapsed(seconds)}` : 'Working…'}
    </div>
  )
}

function formatElapsed(s: number): string {
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`
}
