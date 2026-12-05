import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useI18n } from '../i18n'
import { Icon } from './Icon'

export interface Anchor {
  left: number
  right: number
  top: number
  bottom: number
}

const EDGE = 8
const WIDTH = 360
const GUESS_HEIGHT = 96

/**
 * The small comment box for replying to selected text: the quote on top, a text box below.
 * Opens just below `anchor` (above it when there is no room), inside the window. Enter hands
 * the text to `onSubmit`; Shift+Enter is a new line; Esc, or a press outside, closes it.
 */
export function ReplyBox({
  quote,
  initial = '',
  anchor,
  onSubmit,
  onClose
}: {
  quote: string
  initial?: string
  anchor: Anchor
  onSubmit(text: string): void
  onClose(): void
}): React.JSX.Element {
  const { t } = useI18n()
  const box = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const [text, setText] = useState(initial)
  const onCloseRef = useRef(onClose)
  useLayoutEffect(() => {
    onCloseRef.current = onClose
  })

  // Place it once its size is known; without layout (tests) a plausible size is assumed.
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const w = r.width || WIDTH
    const h = r.height || GUESS_HEIGHT
    const mid = (anchor.left + anchor.right) / 2
    const left = Math.max(EDGE, Math.min(mid - w / 2, window.innerWidth - w - EDGE))
    const below = anchor.bottom + 8
    const top = below + h + EDGE <= window.innerHeight ? below : Math.max(EDGE, anchor.top - h - 8)
    el.style.left = `${left}px`
    el.style.top = `${top}px`
  }, [anchor.left, anchor.right, anchor.top, anchor.bottom])

  useEffect(() => {
    input.current?.focus()
    const end = input.current?.value.length ?? 0
    input.current?.setSelectionRange(end, end)
    const onDown = (e: MouseEvent): void => {
      if (!box.current?.contains(e.target as Node)) onCloseRef.current()
    }
    document.addEventListener('mousedown', onDown, true)
    return () => document.removeEventListener('mousedown', onDown, true)
  }, [])

  const submit = (): void => {
    const v = text.trim()
    if (v) onSubmit(v)
    else onClose()
  }

  return createPortal(
    <div ref={box} className="reply-box" role="dialog" aria-label={t('replyBox')}>
      <div className="reply-box-quote">{quote}</div>
      <div className="reply-box-row">
        <textarea
          ref={input}
          rows={1}
          aria-label={t('replyBoxPlaceholder')}
          placeholder={t('replyBoxPlaceholder')}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation() // not the window's Esc (interrupt the turn)
              onClose()
              return
            }
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              submit()
            }
          }}
        />
        <button
          type="button"
          className="reply-box-go"
          aria-label={t('replyAdd')}
          title={t('replyAdd')}
          disabled={!text.trim()}
          onClick={submit}
        >
          <Icon name="arrowUp" size={14} />
        </button>
      </div>
    </div>,
    document.body
  )
}
