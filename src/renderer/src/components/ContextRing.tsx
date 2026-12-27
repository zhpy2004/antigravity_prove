import { useEffect, useRef, useState } from 'react'
import type { AgyApi } from '../../../shared/ipc-contract'
import type { TranscriptItem } from '../../../shared/types'
import { useI18n } from '../i18n'
import { contextPercent } from '../../../shared/context-estimate'
import { ContextDetails } from './ContextCard'

const RING_CIRCUMFERENCE = 42.73

/** Compact title-bar context ring opening the shared context breakdown popover on demand. */
export function ContextRing({
  usage,
  items,
  sessionId,
  api
}: {
  usage: { used: number; size: number } | null
  items: TranscriptItem[]
  sessionId: string
  api: AgyApi
}): React.JSX.Element {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [seenSession, setSeenSession] = useState(sessionId)
  if (seenSession !== sessionId) {
    setSeenSession(sessionId)
    setOpen(false)
  }
  const wrapRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent): void => {
      if (e.target instanceof Node && !wrapRef.current?.contains(e.target)) {
        setOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      setOpen(false)
      triggerRef.current?.focus({ preventScroll: true })
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [open])

  const pct = contextPercent(usage)
  const label = pct === null ? t('context') : t('contextPct', { pct })
  const level = pct !== null && pct >= 90 ? ' danger' : pct !== null && pct >= 70 ? ' warn' : ''
  const clamped = pct === null ? 0 : Math.min(100, Math.max(0, pct))
  const offset = (RING_CIRCUMFERENCE * (1 - clamped / 100)).toFixed(2)

  return (
    <div className="ctx-ring-wrap" ref={wrapRef}>
      <button
        ref={triggerRef}
        type="button"
        className={`ctx-ring-btn${level}`}
        aria-label={label}
        title={label}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((prev) => !prev)}
      >
        <svg className="ctx-ring-svg" viewBox="0 0 18 18" aria-hidden="true">
          <circle className="ctx-ring-track" cx="9" cy="9" r="6.8" />
          <circle
            className="ctx-ring-fill"
            cx="9"
            cy="9"
            r="6.8"
            strokeDasharray={RING_CIRCUMFERENCE}
            strokeDashoffset={offset}
          />
        </svg>
        <span>{pct === null ? '—' : `${pct}%`}</span>
      </button>
      {open && (
        <div className="menu ctx-ring-pop" role="dialog" aria-label={t('context')}>
          <div className="ctx-ring-head">{label}</div>
          <div className="ctx-ring-body">
            <ContextDetails
              usage={usage}
              items={items}
              sessionId={sessionId}
              api={api}
              onCompact={() => {
                setOpen(false)
                triggerRef.current?.focus({ preventScroll: true })
              }}
            />
          </div>
        </div>
      )}
    </div>
  )
}
