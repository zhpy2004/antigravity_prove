import { useEffect, useMemo, useRef, useState } from 'react'
import type { AgyApi } from '../../../shared/ipc-contract'
import type { Attachment, SessionView, TranscriptItem } from '../../../shared/types'
import type { ViewMode } from '../store'
import { AskCard } from './AskCard'
import { Markdown } from './Markdown'
import { PermissionCard } from './PermissionCard'
import { ToolRow } from './ToolRow'
import { AttachmentChips } from './AttachmentTray'
import { ReviewCommentCards } from './ReviewCommentCards'
import { splitReviewComments } from '../../../shared/review-comments'
import { useI18n, type Translate } from '../i18n'

/** The reducer writes these notices in English; show them in the UI language. */
function noticeText(text: string, t: Translate, resetAt?: number): string {
  if (text === 'Interrupted') return t('interrupted')
  if (text.startsWith('Error: ')) {
    const msg = t('errorNotice', { message: text.slice(7) })
    return resetAt === undefined
      ? msg
      : `${msg} ${t('resetAtLocal', { at: new Date(resetAt).toLocaleString() })}`
  }
  return text
}

function UserMessage({
  text,
  attachments
}: {
  text: string
  attachments?: Attachment[]
}): React.JSX.Element {
  const split = useMemo(() => splitReviewComments(text), [text])
  return (
    <div className="msg user">
      {split && split.comments.length > 0 && <ReviewCommentCards comments={split.comments} />}
      {split ? split.rest : text}
      {attachments && <AttachmentChips items={attachments} />}
    </div>
  )
}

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
  const { t } = useI18n()
  switch (item.type) {
    case 'user':
      return <UserMessage text={item.text} attachments={item.attachments} />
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
      return <div className="notice">{noticeText(item.text, t, item.resetAt)}</div>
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
  const { t } = useI18n()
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
            {t('desktopNote')}
          </div>
        )}
        {view.items
          .filter((item) => mode === 'verbose' || !isHostTool(item))
          .map((item) => (
            <Item key={item.id} item={item} mode={mode} sessionId={view.sessionId} api={api} />
          ))}
        {view.loading && view.items.length === 0 && (
          <div className="notice" role="status">
            {t('loadingSession')}
          </div>
        )}
        {view.running && <Working key={view.sessionId} />}
        {view.exited && (
          <div className="card exited">
            <span>{t('agentExited')}</span>
            <button
              type="button"
              className="btn primary"
              disabled={restarting}
              onClick={() => (onRestart ? onRestart() : void api.restartAgent())}
            >
              {restarting ? t('restarting') : t('restart')}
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
  const { t } = useI18n()
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const start = Date.now()
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [])
  return (
    <div className="working" aria-label={t('working')}>
      {seconds > 0 ? t('workingFor', { time: formatElapsed(seconds, t) }) : t('workingDots')}
    </div>
  )
}

function formatElapsed(s: number, t: Translate): string {
  return s < 60 ? t('seconds', { s }) : t('minutesSeconds', { m: Math.floor(s / 60), s: s % 60 })
}
