import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { useI18n } from '../i18n'
import { Icon } from './Icon'

const LENGTHS = [39, 30, 21, 15]

/** Keep the reading position visible without fighting the user browsing the tick list. */
function centerCurrent(rail: HTMLDivElement | null): void {
  if (!rail || rail.matches(':hover, :has(:focus-visible)')) return
  const current = rail.querySelector<HTMLButtonElement>('[aria-current]')
  if (!current) return
  const rows = Math.floor(rail.clientHeight / (current.offsetHeight || 1))
  rail.scrollTop = current.offsetTop - Math.floor(rows / 2) * current.offsetHeight
}

function bookmarks(key: string): number[] {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(key) ?? '[]')
    return Array.isArray(saved) ? saved.filter(Number.isInteger) : []
  } catch {
    return []
  }
}

/** Read only the rendered answer in this turn, excluding thought, tools and action buttons. */
function answer(anchor: Element): string {
  let text = ''
  for (
    let row = anchor.nextElementSibling;
    row && !row.classList.contains('turn-anchor');
    row = row.nextElementSibling
  ) {
    if (!row.matches('.msg.agent')) continue
    const reply = Array.from(row.querySelectorAll(':scope > .markdown'), (node) => node.textContent)
      .join(' ')
      .trim()
    if (reply) text = reply.slice(0, 420)
  }
  return text
}

export function TurnNavigation({
  sessionId,
  count,
  chatRef,
  onJump
}: {
  sessionId: string
  count: number
  chatRef: RefObject<HTMLDivElement | null>
  onJump: (anchor: HTMLElement) => void
}): React.JSX.Element {
  const { t } = useI18n()
  const list = useRef<HTMLDivElement>(null)
  const closeTimer = useRef<number | undefined>(undefined)
  const cancelClose = (): void => window.clearTimeout(closeTimer.current)
  useLayoutEffect(() => cancelClose, [])
  const [active, setActive] = useState(count - 1)
  const [peek, setPeek] = useState<{
    index: number
    title: string
    reply: string
    y: number
    height: number
    dismissed?: boolean
  } | null>(null)
  const storageKey = 'turn-bookmarks.' + sessionId
  const [saved, setSaved] = useState(() => bookmarks(storageKey))
  const tick = (i: number): HTMLButtonElement | undefined =>
    list.current?.getElementsByTagName('button')[i]

  useLayoutEffect(() => {
    const chat = chatRef.current
    if (!chat) return
    // Live collection: the transcript can replace nodes when loading history or toggling modes.
    const anchors = chat.getElementsByClassName('turn-anchor')
    const column = chat.querySelector<HTMLElement>('.column')
    const locate = (): void => {
      if (!chat.clientHeight || !anchors.length) return
      if (
        !column?.style.minHeight &&
        chat.scrollHeight - chat.scrollTop - chat.clientHeight <= 13
      ) {
        setActive(anchors.length - 1)
        return
      }
      const y = chat.getBoundingClientRect().top + 26
      let lo = 0
      let hi = anchors.length
      while (lo + 1 < hi) {
        const mid = (lo + hi) >>> 1
        if (anchors[mid].getBoundingClientRect().top <= y) lo = mid
        else hi = mid
      }
      setActive(lo)
    }
    locate()
    chat.addEventListener('scroll', locate)
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(locate) : null
    observer?.observe(chat)
    if (column) observer?.observe(column)
    return () => {
      chat.removeEventListener('scroll', locate)
      observer?.disconnect()
    }
  }, [chatRef, count])

  useLayoutEffect(() => {
    centerCurrent(list.current)
  }, [active, count])

  useLayoutEffect(() => {
    const rail = list.current
    if (!rail || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => centerCurrent(rail))
    observer.observe(rail)
    return () => observer.disconnect()
  }, [])

  const anchorAt = (index: number): HTMLElement | undefined =>
    chatRef.current?.getElementsByClassName('turn-anchor')[index] as HTMLElement | undefined

  const show = (index: number): void => {
    cancelClose()
    const anchor = anchorAt(index)
    const button = tick(index)
    const chat = chatRef.current
    if (!anchor || !button || !chat) return
    const rect = button.getBoundingClientRect()
    setPeek({
      index,
      title: anchor.dataset.prompt || t('turnNumber', { n: index + 1 }),
      reply: answer(anchor),
      y: rect.top + rect.height / 2 - chat.getBoundingClientRect().top,
      height: chat.clientHeight
    })
  }
  const jump = (index: number): void => {
    const anchor = anchorAt(index)
    if (!anchor) return
    // Keep the fan under a stationary mouse after clicking, but dismiss the preview.
    setPeek(
      peek && tick(index)?.matches(':hover') && window.matchMedia?.('(hover: hover)').matches
        ? { ...peek, dismissed: true }
        : null
    )
    setActive(index)
    onJump(anchor)
  }
  const toggle = (index: number): void => {
    const next = saved.includes(index) ? saved.filter((i) => i !== index) : [...saved, index]
    setSaved(next)
    try {
      if (next.length) sessionStorage.setItem(storageKey, JSON.stringify(next))
      else sessionStorage.removeItem(storageKey)
    } catch {
      // Without session storage the marks still work in this open conversation.
    }
  }
  const marked = !!peek && saved.includes(peek.index)
  return (
    <nav
      className="turn-nav"
      aria-label={t('conversationTurns')}
      onPointerEnter={cancelClose}
      onPointerLeave={() => {
        cancelClose()
        closeTimer.current = window.setTimeout(() => {
          setPeek(null)
          centerCurrent(list.current)
        }, 90)
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setPeek(null)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && peek) {
          e.stopPropagation()
          tick(peek.index)?.focus({ preventScroll: true })
          setPeek(null)
        }
      }}
    >
      <div
        className="turn-ticks"
        ref={list}
        onScroll={() => {
          if (peek && !peek.dismissed && tick(peek.index)?.matches(':focus-visible, :hover'))
            show(peek.index)
          else setPeek(null)
        }}
      >
        {Array.from({ length: count }, (_, i) => {
          const distance = peek ? Math.abs(i - peek.index) : Infinity
          return (
            <button
              key={i}
              type="button"
              className="turn-tick"
              tabIndex={i === (peek?.index ?? active) ? 0 : -1}
              aria-label={t('jumpToTurn', { n: i + 1 })}
              aria-current={i === active ? 'location' : undefined}
              data-bookmarked={saved.includes(i) || undefined}
              data-peek={distance === 0 || undefined}
              onPointerEnter={(e) => {
                if (e.pointerType !== 'touch') show(i)
              }}
              onFocus={() => show(i)}
              onClick={() => jump(i)}
              onKeyDown={(e) => {
                let next = i
                if (e.key === 'ArrowUp') next--
                else if (e.key === 'ArrowDown') next++
                else if (e.key === 'Home') next = 0
                else if (e.key === 'End') next = count - 1
                else return
                e.preventDefault()
                tick(Math.max(0, Math.min(count - 1, next)))?.focus()
              }}
            >
              <span style={{ width: LENGTHS[distance] ?? 9 }} />
            </button>
          )
        })}
      </div>
      {peek && !peek.dismissed && (
        <div
          className="turn-peek"
          style={{
            top: peek.y,
            transform: `translateY(clamp(${-peek.y}px, -50%, calc(${peek.height - peek.y}px - 100%)))`
          }}
        >
          <button
            type="button"
            className="turn-go"
            onClick={() => {
              tick(peek.index)?.focus({ preventScroll: true })
              jump(peek.index)
            }}
          >
            <strong>{peek.title}</strong>
            {peek.reply && <span>{peek.reply}</span>}
          </button>
          <button
            type="button"
            className="turn-bookmark"
            aria-label={t(marked ? 'removeBookmark' : 'addBookmark')}
            aria-pressed={marked}
            onClick={() => toggle(peek.index)}
          >
            <Icon name="bookmark" size={16} />
          </button>
        </div>
      )}
    </nav>
  )
}
