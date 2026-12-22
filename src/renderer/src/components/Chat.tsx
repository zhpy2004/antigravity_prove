import { ForkActions, Origin } from './SessionForks'
import { useReturnPoint } from './fork-context'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ActivityItem } from '../../../shared/activity'
import type { AgyApi } from '../../../shared/ipc-contract'
import type { Attachment, SessionView, ToolItem, TranscriptItem } from '../../../shared/types'
import { AskCard } from './AskCard'
import { LiveSubagentRows } from './LiveSubagentRows'
import { McpAppCards } from './SkillWidget'
import { Markdown } from './Markdown'
import { PermissionCard } from './PermissionCard'
import { useElapsed, formatElapsed } from './useElapsed'
import { mcpError } from '../mcp-error'
import { ToolRow } from './ToolRow'
import { TurnActivity } from './TurnActivity'
import { TurnChanges } from './TurnChanges'
import { toolFailed, turnRows } from './turn-activity'
import { AttachmentChips } from './AttachmentTray'
import { ReviewCommentCards } from './ReviewCommentCards'
import { ActionChip } from './ActionChip'
import { MessageActions, UserMessageActions } from './MessageActions'
import { SelectionMenu } from './SelectionMenu'
import { usePathMenu } from './use-path-menu'
import { PrCard } from './PrCard'
import { splitReviewComments } from '../../../shared/review-comments'
import { splitBlocks, type PromptBlock } from '../../../shared/prompt-blocks'
import { splitReplies } from '../../../shared/reply-blocks'
import { SlotBoundary, usePlugins } from '../plugins/PluginProvider'
import type { RendererPlugin } from '../plugins/api'
import { findPrUrls, parseActionMarker } from '../../../shared/agent-actions'
import { useI18n, type Translate } from '../i18n'
import { Icon } from './Icon'
import { useSmoothText } from '../smooth-text'
import { TurnNavigation } from './TurnNavigation'

/** The reducer writes these notices in English; show them in the UI language. */
function noticeText(text: string, t: Translate, resetAt?: number): string {
  const skipped = /^(MCP_[A-Z_]+) ([a-z][a-z0-9_-]{0,31})$/.exec(text)
  if (skipped) return t('appMcpSkipped', { id: skipped[2], reason: mcpError(skipped[1], t) })
  if (/\bMCP_[A-Z_]+$/.test(text)) return mcpError(text, t)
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
  const { enabled } = usePlugins()
  // Each enabled plugin's block tags (only tags under its own id prefix), tag → plugin.
  const owners = useMemo(() => {
    const m = new Map<string, { plugin: RendererPlugin; render: BlockRender }>()
    for (const p of enabled)
      for (const b of p.slots.promptBlocks ?? [])
        if (b.tag.startsWith(`${p.manifest.id}-`) && !m.has(b.tag))
          m.set(b.tag, { plugin: p, render: b.render })
    return m
  }, [enabled])
  // The composer sends review comments first, then plugin blocks, then the text; blocks on their
  // own (or before comments) are read too.
  const parsed = useMemo(() => {
    const tags = new Set([...owners.keys(), 'mcp-app-context'])
    let blocks: PromptBlock[] = []
    let body = text
    const lead = tags.size ? splitBlocks(body, tags) : null
    if (lead) {
      blocks = lead.blocks
      body = lead.rest
    }
    const split = splitReviewComments(body)
    if (split) {
      body = split.rest
      const after = tags.size ? splitBlocks(body, tags) : null
      if (after) {
        blocks = [...blocks, ...after.blocks]
        body = after.rest
      }
    }
    // Replies to selected agent text come last, right before what the user typed.
    const replied = splitReplies(body)
    if (replied) body = replied.rest
    return { blocks, comments: split?.comments ?? [], replies: replied?.replies ?? [], body }
  }, [text, owners])
  const action = useMemo(() => parseActionMarker(text), [text])
  if (action) {
    const label =
      action.name === 'commit' ? '/commit' : action.draft ? '/create-pr --draft' : '/create-pr'
    return (
      <div className="msg user turn-anchor" data-prompt={label}>
        <ActionChip label={label} text={text} />
      </div>
    )
  }
  const prompt =
    parsed.body.trim() ||
    parsed.replies[0]?.text ||
    parsed.blocks[0]?.label ||
    parsed.comments[0]?.body ||
    attachments?.[0]?.name
  // The full-width row lets the Copy below the bubble show when the pointer is anywhere near it.
  return (
    <div className="user-row turn-anchor" data-prompt={prompt?.slice(0, 240)}>
      <div className="msg user">
        {parsed.comments.length > 0 && <ReviewCommentCards comments={parsed.comments} />}
        {parsed.blocks.map((b, i) => {
          if (b.tag === 'mcp-app-context')
            return (
              <details key={i} className="app-context">
                <summary>{b.label}</summary>
                {b.text}
              </details>
            )
          const owner = owners.get(b.tag)
          if (!owner) return null
          const Render = owner.render
          return (
            <SlotBoundary key={i} pluginId={owner.plugin.manifest.id}>
              <Render label={b.label} text={b.text} />
            </SlotBoundary>
          )
        })}
        {parsed.replies.map((r, i) => (
          <div key={i} className="reply-sent">
            <div className="reply-quote">{r.quote}</div>
            <div className="reply-text">{r.text}</div>
          </div>
        ))}
        {parsed.body}
        {attachments && <AttachmentChips items={attachments} />}
      </div>
      <UserMessageActions text={parsed.body.trim()} />
    </div>
  )
}

type BlockRender = NonNullable<RendererPlugin['slots']['promptBlocks']>[number]['render']

const PR_TAG = /<pr-created>([\s\S]*?)<\/pr-created>/g

/**
 * Agent text with each valid `<pr-created>URL</pr-created>` turned into a PR card. While `live`
 * (the reply still streaming) new text is eased in rather than pasted a batch at a time.
 */
function AgentText({
  text: full,
  sessionId,
  api,
  live = false
}: {
  text: string
  sessionId: string
  api: AgyApi
  live?: boolean
}): React.JSX.Element {
  const text = useSmoothText(full, live)
  const parts = useMemo(() => {
    const out: Array<{ md: string } | { pr: ReturnType<typeof findPrUrls>[number] }> = []
    let at = 0
    for (const m of text.matchAll(PR_TAG)) {
      const body = m[1].trim()
      const found = findPrUrls(body)
      if (found.length !== 1 || found[0].url !== body) continue
      const idx = m.index ?? 0
      if (idx > at) out.push({ md: text.slice(at, idx) })
      out.push({ pr: found[0] })
      at = idx + m[0].length
    }
    if (at < text.length) out.push({ md: text.slice(at) })
    return out
  }, [text])
  return (
    <>
      {parts.map((p, i) =>
        'pr' in p ? (
          <PrCard key={i} pr={p.pr} api={api} />
        ) : (
          <Markdown key={i} text={p.md} api={api} sessionId={sessionId} />
        )
      )}
    </>
  )
}

function Item({
  item,
  sessionId,
  api,
  finalDiffs,
  live = false,
  activeTool = false,
  onOpenActivity
}: {
  item: TranscriptItem
  finalDiffs?: ToolItem['diffs']
  sessionId: string
  api: AgyApi
  /** The reply that is still streaming. */
  live?: boolean
  activeTool?: boolean
  onOpenActivity?: (item: ToolItem) => void
}): React.JSX.Element | null {
  const { t } = useI18n()
  switch (item.type) {
    case 'user':
      return <UserMessage text={item.text} attachments={item.attachments} />
    case 'agent':
      return (
        <div className={finalDiffs ? 'msg agent turn-answer' : 'msg agent'}>
          <AgentText text={item.text} sessionId={sessionId} api={api} live={live} />
          {!!finalDiffs?.length && <TurnChanges diffs={finalDiffs} />}
          <MessageActions sessionId={sessionId} text={item.text}>
            {finalDiffs && <ForkActions itemId={item.id} />}
          </MessageActions>
          {finalDiffs && <Origin itemId={item.id} />}
        </div>
      )
    case 'thought':
      return <div className="msg thought">{item.text}</div>
    case 'tool':
      return (
        <ToolItemView
          item={item}
          sessionId={sessionId}
          live={activeTool}
          onOpenActivity={activeTool ? onOpenActivity : undefined}
        />
      )
    case 'permission':
      return <PermissionCard item={item} sessionId={sessionId} api={api} />
    case 'ask':
      return <AskCard item={item} sessionId={sessionId} api={api} />
    case 'notice':
      return <div className="notice">{noticeText(item.text, t, item.resetAt)}</div>
  }
}

/** Within this many pixels of the end, the chat counts as "at the bottom" and follows new output. */
const STICK_PX = 40
/** Further than this from the end, the "back to bottom" button shows. */
const AWAY_PX = 200

function latestQuestion(end: HTMLElement | null): Element | null {
  const last = end?.previousElementSibling
  return last?.classList.contains('ask-card') && last.querySelector('.ask-question') ? last : null
}

function followLatest(end: HTMLElement | null): void {
  // A tall question should open at its heading, even when the resize observer follows
  // a page change. Keep the bottom in view while typing a custom answer.
  const latest = latestQuestion(end)
  if (latest && !latest.querySelector('.ask-text:focus')) {
    latest.scrollIntoView?.({ block: 'start' })
  } else end?.scrollIntoView?.({ block: 'end' })
}

const HOST_PREFIX = 'mcp_agyhost_'
type ToolCard = NonNullable<RendererPlugin['slots']['toolCards']>[string]

/**
 * A plugin tool call (`mcp_agyhost_<id>_<tool>`) is drawn by that plugin's card when the plugin is
 * on and has one, keyed by `toolNameFor(id, tool)` or the bare tool name; else a normal tool row.
 */
function findToolCard(
  item: ToolItem,
  enabled: RendererPlugin[]
): { plugin: RendererPlugin; Card: ToolCard } | undefined {
  if (item.name.startsWith(HOST_PREFIX)) {
    const short = item.name.slice(HOST_PREFIX.length)
    for (const p of enabled) {
      const id = p.manifest.id
      if (!short.startsWith(`${id}_`)) continue
      const cards = p.slots.toolCards ?? {}
      const tool = short.slice(id.length + 1)
      const Card = Object.hasOwn(cards, short)
        ? cards[short]
        : Object.hasOwn(cards, tool)
          ? cards[tool]
          : undefined
      if (Card) return { plugin: p, Card }
      break
    }
  }
  return undefined
}

function ToolItemView({
  item,
  sessionId,
  live = false,
  onOpenActivity
}: {
  item: ToolItem
  sessionId: string
  live?: boolean
  onOpenActivity?: (item: ToolItem) => void
}): React.JSX.Element {
  const { enabled, hostFor } = usePlugins()
  const found = findToolCard(item, enabled)
  if (!found) return <ToolRow item={item} live={live} onOpenActivity={onOpenActivity} />
  const { plugin, Card } = found
  const raw = item.rawInput
  const args: Record<string, unknown> =
    raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...(raw as object) } : {}
  delete args.toolSummary
  return (
    <SlotBoundary pluginId={plugin.manifest.id}>
      <Card host={hostFor(plugin.manifest.id)} sessionId={sessionId} item={item} args={args} />
    </SlotBoundary>
  )
}

export function Chat({
  view,
  api,
  onRestart,
  restarting = false,
  worktreeCleaned = false,
  onOpenActivity,
  runningSubagents = [],
  onOpenActivityItem
}: {
  view: SessionView
  api: AgyApi
  onRestart?: () => void
  restarting?: boolean
  /** The session's worktree was cleaned up: a note on top, and no composer below. */
  worktreeCleaned?: boolean
  onOpenActivity?: (item: ToolItem) => void
  runningSubagents?: ActivityItem[]
  onOpenActivityItem?: (item: ActivityItem) => void
}): React.JSX.Element {
  const { t } = useI18n()
  const endRef = useRef<HTMLDivElement>(null)
  const chatRef = useRef<HTMLDivElement>(null)
  const paths = usePathMenu(api, view.sessionId)
  const columnRef = useRef<HTMLDivElement>(null)
  // Follow new items and text streaming into the last one, but only while the view is at the
  // bottom: scrolling up to read stops following, coming back (or sending) resumes it.
  const stick = useRef(true)
  const { enabled } = usePlugins()
  const rows = useMemo(
    () => turnRows(view.items, view.running, (item) => !!findToolCard(item, enabled)),
    [view.items, view.running, enabled]
  )
  const last = view.items.at(-1)
  let showingProgress = runningSubagents.length > 0
  const activeToolIds = new Set<string>()
  if (view.running) {
    for (let i = rows.length - 1; i >= 0; i--) {
      const row = rows[i]
      if (row.kind !== 'item') continue
      if (row.item.type === 'user') break
      const it = row.item
      if (
        it.type === 'tool' &&
        !toolFailed(it) &&
        (it.status === 'in_progress' || it.status === 'pending')
      ) {
        activeToolIds.add(it.id)
        showingProgress = true
      } else if (
        (it.type === 'permission' && !it.resolution) ||
        (it.type === 'ask' && !it.answers && !it.deferred)
      ) {
        showingProgress = true
      }
    }
  }
  const thinking = last?.type === 'thought' && !!last.text.trim()
  const tail = `${view.items.length}:${last && 'text' in last ? last.text.length : 0}`
  const users = view.items.reduce((n, i) => (i.type === 'user' ? n + 1 : n), 0)
  const seenUsers = useRef(users)
  // Where the reader is, per session: far enough up to offer "back to bottom", and the output
  // (tail) on screen when they last scrolled, so output arriving below marks the button.
  const [pos, setPos] = useState<{ sid: string; away: boolean; seen: string } | null>(null)
  const current = useRef({ sid: view.sessionId, tail })
  useLayoutEffect(() => {
    current.current = { sid: view.sessionId, tail }
  })
  // Set while the button's smooth scroll runs, so its in-between positions don't stop following.
  const jumping = useRef(false)
  // A short final turn may need space below it to align its prompt with the top of the chat.
  const reading = useRef<number | null>(null)
  const releaseTurn = (): void => {
    reading.current = null
    if (columnRef.current) columnRef.current.style.minHeight = ''
  }
  useEffect(() => {
    const el = chatRef.current
    if (!el) return
    const onScroll = (): void => {
      const gap = el.scrollHeight - el.scrollTop - el.clientHeight
      if (jumping.current && gap > STICK_PX) return
      jumping.current = false
      if (reading.current !== null && gap > STICK_PX && !columnRef.current?.style.minHeight) {
        releaseTurn()
      }
      stick.current = reading.current === null && gap <= STICK_PX
      const { sid, tail: seen } = current.current
      // The current question can be taller than the viewport. Don't cover its choices
      // with the jump button until the reader scrolls up past the card.
      const away =
        reading.current !== null ||
        (gap > AWAY_PX && gap > (latestQuestion(endRef.current)?.clientHeight ?? 0))
      // A smooth jump can span hundreds of messages. Only redraw the transcript when the
      // bottom button changes, not on every frame of the scroll.
      setPos((prev) =>
        prev?.sid === sid && prev.away === away && prev.seen === seen ? prev : { sid, away, seen }
      )
    }
    const onScrollEnd = (): void => {
      if (reading.current !== null && Math.abs(el.scrollTop - reading.current) > 1) {
        releaseTurn()
        onScroll()
      }
    }
    // Opening details is a reading action. Keep the clicked row in place even if opening
    // it makes the previously short conversation taller than the viewport.
    const onExpand = (e: MouseEvent): void => {
      if (
        e.target instanceof Element &&
        e.target.closest(
          ':is(.turn-activity,.activity-step,.step-body,.turn-changes,.tool-row,.ask-card) button[aria-expanded="false"], button.raw-toggle[aria-expanded="false"]'
        )
      ) {
        stick.current = false
        jumping.current = false
      }
    }
    const col = columnRef.current
    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            // Smooth text can grow without another agent event.
            if (stick.current) followLatest(endRef.current)
            else onScroll()
          })
    if (col && observer) {
      observer.observe(col)
      el.addEventListener('click', onExpand, true)
    }
    el.addEventListener('scroll', onScroll)
    el.addEventListener('scrollend', onScrollEnd)
    return () => {
      observer?.disconnect()
      el.removeEventListener('click', onExpand, true)
      el.removeEventListener('scroll', onScroll)
      el.removeEventListener('scrollend', onScrollEnd)
    }
  }, [])
  const away = !!pos && pos.sid === view.sessionId && pos.away
  const unseen = away && pos.seen !== tail
  useLayoutEffect(() => {
    releaseTurn()
    jumping.current = false
    stick.current = true
  }, [view.sessionId])
  useLayoutEffect(() => {
    if (users > seenUsers.current) {
      releaseTurn()
      stick.current = true
    }
    seenUsers.current = users
  }, [users])
  useReturnPoint(stick, users)
  useEffect(() => {
    if (stick.current) followLatest(endRef.current)
  }, [tail, view.sessionId])
  const jumpToTurn = (anchor: HTMLElement): void => {
    const el = chatRef.current
    const col = columnRef.current
    if (!el || !col) return
    jumping.current = false
    stick.current = false
    releaseTurn()
    const top = Math.max(0, anchor.getBoundingClientRect().top - col.getBoundingClientRect().top)
    reading.current = top
    if (top >= el.scrollHeight - el.clientHeight - STICK_PX) {
      const style = getComputedStyle(el)
      const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)
      col.style.minHeight = `${top + el.clientHeight - padding}px`
    }
    setPos({ sid: view.sessionId, away: true, seen: tail })
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    el.scrollTo?.({ top, behavior: reduced ? 'instant' : 'smooth' })
  }
  const backToBottom = (): void => {
    const el = chatRef.current
    if (!el) return
    releaseTurn()
    jumping.current = true
    stick.current = true
    setPos(null)
    el.scrollTo?.({ top: el.scrollHeight, behavior: 'smooth' })
  }
  return (
    <div className="chat-stage">
      {paths.popup}
      <div
        className="chat"
        role="log"
        aria-live="polite"
        ref={chatRef}
        onContextMenu={paths.context}
      >
        <SelectionMenu container={chatRef} sessionId={view.sessionId} />
        <div className="column" ref={columnRef}>
          {view.source === 'desktop' && (
            <div className="notice desktop-note" role="note">
              {t('desktopNote')}
            </div>
          )}
          {(worktreeCleaned || view.worktreeGone) && (
            <div className="notice worktree-cleaned-note" role="note">
              {view.worktreeGone ? t('worktreeCleanedNoLoad') : t('worktreeCleanedBanner')}
            </div>
          )}
          <TurnActivity
            key={view.sessionId}
            rows={rows}
            onOpenActivity={onOpenActivity}
            render={(item, finalDiffs, openActivity) => (
              <Item
                key={item.id}
                item={item}
                finalDiffs={finalDiffs}
                sessionId={view.sessionId}
                api={api}
                live={view.running && item === last && item.type === 'agent'}
                activeTool={item.type === 'tool' && activeToolIds.has(item.id)}
                onOpenActivity={openActivity}
              />
            )}
          />
          {view.items.some((item) => item.type === 'tool') && (
            <McpAppCards
              key={`apps:${view.sessionId}`}
              api={api}
              sessionId={view.sessionId}
              revision={view.items.length * 2 + Number(view.running)}
            />
          )}
          {view.loading && view.items.length === 0 && (
            <div className="notice" role="status">
              {t('loadingSession')}
            </div>
          )}
          <LiveSubagentRows items={runningSubagents} onOpen={onOpenActivityItem} />
          {view.running && (
            <Working
              hidden={showingProgress}
              thinking={thinking}
              key={`working:${view.sessionId}`}
            />
          )}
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
        {away && (
          // A zero-height sticky strip at the end of the scroller keeps the button above the input.
          <div className="to-bottom-dock">
            <button
              type="button"
              className="to-bottom"
              aria-label={unseen ? t('backToBottomNew') : t('backToBottom')}
              title={unseen ? t('backToBottomNew') : t('backToBottom')}
              onClick={backToBottom}
            >
              <Icon name="arrowDown" size={16} />
              {unseen && <span className="to-bottom-dot" aria-hidden="true" />}
            </button>
          </div>
        )}
      </div>
      {users > 0 && (
        <TurnNavigation
          key={view.sessionId}
          sessionId={view.sessionId}
          count={users}
          chatRef={chatRef}
          onJump={jumpToTurn}
        />
      )}
    </div>
  )
}

/** "Working… 12s" or "Thinking… 4s": the counter starts when the indicator appears (one per turn). */
function Working({
  hidden,
  thinking
}: {
  hidden: boolean
  thinking: boolean
}): React.JSX.Element | null {
  const { t } = useI18n()
  const [start] = useState(Date.now)
  const seconds = useElapsed(start)
  if (hidden) return null
  const label =
    seconds > 0
      ? t(thinking ? 'thinkingFor' : 'workingFor', { time: formatElapsed(seconds, t) })
      : t(thinking ? 'thinkingDots' : 'workingDots')
  return (
    <div className="working" aria-label={t('working')}>
      {label}
    </div>
  )
}
