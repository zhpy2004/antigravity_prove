import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useI18n } from '../i18n'
import { copyText, runPluginItem } from '../menu-actions'
import { SlotBoundary, usePlugins, useToast } from '../plugins/PluginProvider'
import { Icon } from './Icon'
import { ReplyBox, type Anchor } from './ReplyBox'
import { addReply, REPLY_ADDED_EVENT } from '../replies-store'

export interface ContextMenuItem {
  id: string
  label: string
  icon?: React.ReactNode
  disabled?: boolean
  description?: string
  run(): void
}

/** Keep this far from the window edge, and the size assumed before the menu has been measured. */
const EDGE = 8
const GUESS_WIDTH = 220
const GUESS_ITEM_HEIGHT = 32

/**
 * A menu opened at a point (a right-click). Drawn in the page body at a fixed position, kept
 * inside the viewport. Esc, Tab, a press outside, scrolling or resizing close it; Up / Down /
 * Home / End move between items; Enter runs the focused one. Focus goes into the menu when it
 * opens and back to where it was when it closes by keyboard or by running an item.
 */
export function ContextMenu({
  items,
  position,
  trigger,
  onClose,
  label
}: {
  items: ContextMenuItem[]
  position: { x: number; y: number }
  trigger?: HTMLElement | null
  onClose(): void
  /** The menu's accessible name. */
  label?: string
}): React.JSX.Element {
  const menu = useRef<HTMLDivElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  const onCloseRef = useRef(onClose)
  useLayoutEffect(() => {
    onCloseRef.current = onClose
  })

  // Clamp to the viewport. The element is moved directly (no state), once its size is known;
  // without layout (tests) a plausible size is assumed.
  useLayoutEffect(() => {
    const el = menu.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const w = r.width || GUESS_WIDTH
    const h = r.height || items.length * GUESS_ITEM_HEIGHT + 10
    el.style.left = `${Math.max(EDGE, Math.min(position.x, window.innerWidth - w - EDGE))}px`
    el.style.top = `${Math.max(EDGE, Math.min(position.y, window.innerHeight - h - EDGE))}px`
  }, [position.x, position.y, items])

  useEffect(() => {
    const el = menu.current
    const active = document.activeElement
    opener.current =
      trigger ?? (active instanceof HTMLElement && active !== document.body ? active : null)
    const options = (): HTMLElement[] => [
      ...(el?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? [])
    ]
    options()[0]?.focus()

    const close = (restoreFocus: boolean): void => {
      const back = opener.current
      if (restoreFocus && back?.isConnected) back.focus()
      onCloseRef.current()
    }
    const onDown = (e: MouseEvent): void => {
      if (!el?.contains(e.target as Node) && !trigger?.contains(e.target as Node)) close(false)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' || e.key === 'Tab') {
        e.preventDefault()
        e.stopPropagation()
        close(true)
        return
      }
      const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End']
      if (!keys.includes(e.key)) return
      const opts = options()
      if (!opts.length) return
      e.preventDefault()
      e.stopPropagation()
      const i = opts.indexOf(document.activeElement as HTMLElement)
      const n = opts.length
      const next =
        e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? n - 1
            : e.key === 'ArrowDown'
              ? (i + 1) % n
              : (i - 1 + n) % n
      opts[next].focus()
    }
    // A fixed menu would drift away from the text it was opened on.
    const onScroll = (e: Event): void => {
      if (!el?.contains(e.target as Node)) close(false)
    }
    const dismiss = (): void => close(false)
    document.addEventListener('mousedown', onDown, true)
    document.addEventListener('keydown', onKey, true)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', dismiss)
    window.addEventListener('blur', dismiss)
    return () => {
      document.removeEventListener('mousedown', onDown, true)
      document.removeEventListener('keydown', onKey, true)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', dismiss)
      window.removeEventListener('blur', dismiss)
    }
  }, [trigger])

  const choose = (item: ContextMenuItem): void => {
    try {
      item.run()
    } catch (e) {
      console.error(`[menu] item "${item.id}" failed`, e)
    }
    const back = opener.current
    if (back?.isConnected) back.focus()
    onCloseRef.current()
  }

  return createPortal(
    <div
      ref={menu}
      className="menu context-menu"
      role="menu"
      aria-label={label}
      style={{ left: position.x, top: position.y }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="menuitem"
          tabIndex={-1}
          className="menu-item"
          disabled={item.disabled}
          title={item.description}
          onClick={() => choose(item)}
        >
          <span className="icon" aria-hidden="true">
            {item.icon}
          </span>
          <span>{item.label}</span>
          {item.description && <span className="desc">{item.description}</span>}
        </button>
      ))}
    </div>,
    document.body
  )
}

/** The agent reply a range sits in (only text of agent replies can be replied to), else null. */
function replyOf(range: Range): Element | null {
  const node = range.commonAncestorContainer
  const el = node instanceof Element ? node : node.parentElement
  const msg = el?.closest('.msg.agent') ?? null
  if (!msg || el?.closest('.msg-actions, .turn-changes')) return null
  return msg
}

/** Where a range is on screen; without layout (tests) the point the pointer was at. */
function rangeBox(range: Range, fallback: { x: number; y: number }): Anchor {
  const r = typeof range.getBoundingClientRect === 'function' ? range.getBoundingClientRect() : null
  if (r && (r.width || r.height))
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }
  return { left: fallback.x, right: fallback.x, top: fallback.y, bottom: fallback.y }
}

/**
 * Selected text inside `container`. In an agent reply a small "Reply" bubble shows above it,
 * which opens the reply box (the reply then waits in the composer as a card). Right-click shows
 * Reply (agent replies only), Copy, then the enabled plugins' selection items. With nothing
 * selected (or the selection outside the container) the browser's own menu is left alone.
 */
export function SelectionMenu({
  container,
  sessionId
}: {
  container: React.RefObject<HTMLElement | null>
  sessionId: string
}): React.JSX.Element | null {
  const { t, lang } = useI18n()
  const { enabled } = usePlugins()
  const toast = useToast()
  const [open, setOpen] = useState<{
    x: number
    y: number
    text: string
    sessionId: string
    reply: Anchor | null
  } | null>(null)
  const [bubble, setBubble] = useState<{ anchor: Anchor; text: string; sessionId: string } | null>(
    null
  )
  const [box, setBox] = useState<{ anchor: Anchor; quote: string; sessionId: string } | null>(null)
  const bubbleRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const el = container.current
    if (!el) return
    const onContext = (e: MouseEvent): void => {
      if (e.target instanceof Element && e.target.closest('[data-local-path]')) return
      const sel = window.getSelection()
      if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return
      const text = sel.toString()
      if (!text.trim()) return
      const range = sel.getRangeAt(0)
      if (!el.contains(range.commonAncestorContainer)) return
      e.preventDefault()
      let { clientX: x, clientY: y } = e
      // Opened from the keyboard (the Menu key): there is no pointer, so use the selection.
      if (x === 0 && y === 0 && typeof range.getBoundingClientRect === 'function') {
        const r = range.getBoundingClientRect()
        x = r.left
        y = r.bottom
      }
      setBubble(null)
      setOpen({
        x,
        y,
        text,
        sessionId,
        reply: replyOf(range) ? rangeBox(range, { x, y }) : null
      })
    }
    // After a selection is made with the mouse (or Shift+arrows), offer Reply above it.
    const offer = (e: MouseEvent | KeyboardEvent): void => {
      if (e instanceof MouseEvent && e.button !== 0) return
      // the selection is final only after this event
      setTimeout(() => {
        const sel = window.getSelection()
        if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return setBubble(null)
        const range = sel.getRangeAt(0)
        const text = sel.toString().trim()
        if (!text || !el.contains(range.commonAncestorContainer) || !replyOf(range))
          return setBubble(null)
        const at = e instanceof MouseEvent ? { x: e.clientX, y: e.clientY } : { x: 0, y: 0 }
        setBubble({ anchor: rangeBox(range, at), text, sessionId })
      }, 0)
    }
    const onKeyUp = (e: KeyboardEvent): void => {
      if (e.shiftKey) offer(e)
    }
    el.addEventListener('contextmenu', onContext)
    el.addEventListener('mouseup', offer)
    el.addEventListener('keyup', onKeyUp)
    return () => {
      el.removeEventListener('contextmenu', onContext)
      el.removeEventListener('mouseup', offer)
      el.removeEventListener('keyup', onKeyUp)
    }
  }, [container, sessionId])

  // The bubble goes with a press elsewhere, Esc, or the selection going away; when the chat
  // scrolls (the reader, or new output being followed) it moves along with the selection.
  const shown = !!bubble
  useEffect(() => {
    if (!shown) return
    const hide = (): void => setBubble(null)
    const onDown = (e: MouseEvent): void => {
      if (!bubbleRef.current?.contains(e.target as Node)) hide()
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') hide()
    }
    const onSel = (): void => {
      if (window.getSelection()?.isCollapsed) hide()
    }
    const follow = (): void => {
      const sel = window.getSelection()
      if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return hide()
      const range = sel.getRangeAt(0)
      if (!replyOf(range)) return hide()
      setBubble(
        (b) => b && { ...b, anchor: rangeBox(range, { x: b.anchor.left, y: b.anchor.top }) }
      )
    }
    document.addEventListener('mousedown', onDown, true)
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('selectionchange', onSel)
    window.addEventListener('scroll', follow, true)
    window.addEventListener('resize', follow)
    return () => {
      document.removeEventListener('mousedown', onDown, true)
      document.removeEventListener('keydown', onKey, true)
      document.removeEventListener('selectionchange', onSel)
      window.removeEventListener('scroll', follow, true)
      window.removeEventListener('resize', follow)
    }
  }, [shown])

  const startReply = (quote: string, anchor: Anchor): void => {
    setBubble(null)
    setBox({ anchor, quote: quote.trim(), sessionId })
  }

  const bubbleEl =
    bubble && bubble.sessionId === sessionId
      ? createPortal(
          <button
            ref={bubbleRef}
            type="button"
            className="reply-bubble"
            style={{
              left: (bubble.anchor.left + bubble.anchor.right) / 2,
              top: bubble.anchor.top
            }}
            // keep the selection: a press here must not collapse it before the click
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => startReply(bubble.text, bubble.anchor)}
          >
            <Icon name="reply" size={14} />
            <span>{t('reply')}</span>
          </button>,
          document.body
        )
      : null

  const boxEl =
    box && box.sessionId === sessionId ? (
      <ReplyBox
        quote={box.quote}
        anchor={box.anchor}
        onClose={() => setBox(null)}
        onSubmit={(text) => {
          addReply(sessionId, { quote: box.quote, text })
          setBox(null)
          window.getSelection()?.removeAllRanges()
          window.dispatchEvent(new CustomEvent(REPLY_ADDED_EVENT, { detail: { sessionId } }))
        }}
      />
    ) : null

  if (!open || open.sessionId !== sessionId)
    return (
      <>
        {bubbleEl}
        {boxEl}
      </>
    )
  const { text, reply } = open
  const items: ContextMenuItem[] = [
    ...(reply
      ? [
          {
            id: 'reply',
            label: t('reply'),
            icon: <Icon name="reply" size={14} />,
            run: () => startReply(text, reply)
          }
        ]
      : []),
    {
      id: 'copy',
      label: t('copy'),
      icon: <Icon name="copy" size={14} />,
      run: () =>
        void copyText(text).then((ok) => toast({ text: ok ? t('copied') : t('copyTextFailed') }))
    },
    ...enabled.flatMap((p) =>
      (p.slots.selectionMenuItems ?? []).map((it) => ({
        id: `${p.manifest.id}:${it.id}`,
        label: it.label[lang],
        icon: it.icon ? <SlotBoundary pluginId={p.manifest.id}>{it.icon}</SlotBoundary> : undefined,
        run: () => runPluginItem(p.manifest.id, () => it.run({ sessionId, text }))
      }))
    )
  ]
  return (
    <>
      {boxEl}
      <ContextMenu
        items={items}
        position={{ x: open.x, y: open.y }}
        label={t('selectionMenu')}
        onClose={() => setOpen(null)}
      />
    </>
  )
}
