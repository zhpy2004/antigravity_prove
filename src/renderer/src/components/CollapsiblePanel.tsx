import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'

const MORPH_MS = 200

function isMotionReduced(): boolean {
  if (typeof document !== 'undefined' && document.documentElement.dataset.motion === 'off') {
    return true
  }
  return (
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  )
}

function easeOutCubic(p: number): number {
  return 1 - (1 - p) ** 3
}

/**
 * Interruptible 200ms ease-out height morphing for disclosures and panels.
 * Reverses cleanly mid-flight from the live height, unmounts children once collapsed,
 * and snaps immediately under `prefers-reduced-motion: reduce` or `data-motion="off"`.
 */
export function CollapsiblePanel({
  open,
  children,
  className
}: {
  open: boolean
  children: ReactNode
  className?: string
}): React.JSX.Element | null {
  const [rendered, setRendered] = useState(open)
  if (open && !rendered) setRendered(true)
  else if (!open && rendered && isMotionReduced()) setRendered(false)
  const panelRef = useRef<HTMLDivElement>(null)
  const innerRef = useRef<HTMLDivElement>(null)
  const rafRef = useRef(0)
  const heightRef = useRef<number | null>(open ? null : 0)
  const mountedRef = useRef(false)

  useLayoutEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true
      if (panelRef.current) {
        panelRef.current.style.height = open ? 'auto' : '0px'
      }
      heightRef.current = open ? null : 0
      return
    }
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = 0
    }
    let cancelled = false
    const finishClose = (): void => {
      heightRef.current = 0
      queueMicrotask(() => {
        if (!cancelled) setRendered(false)
      })
    }
    const el = panelRef.current
    const inner = innerRef.current
    if (!el || !inner) {
      if (!open) finishClose()
      return () => {
        cancelled = true
      }
    }
    const reduced = isMotionReduced()
    if (open) {
      const startH = heightRef.current ?? 0
      const target = inner.scrollHeight
      if (reduced || target <= 0 || typeof requestAnimationFrame !== 'function') {
        el.classList.remove('morphing')
        el.style.height = 'auto'
        heightRef.current = null
        return
      }
      el.classList.add('morphing')
      el.style.height = `${startH}px`
      heightRef.current = startH
      const startT = performance.now()
      const step = (now: number): void => {
        if (cancelled) return
        const p = Math.min(1, Math.max(0, (now - startT) / MORPH_MS))
        const nextH = startH + (inner.scrollHeight - startH) * easeOutCubic(p)
        heightRef.current = nextH
        if (p >= 1) {
          el.classList.remove('morphing')
          el.style.height = 'auto'
          heightRef.current = null
          rafRef.current = 0
          return
        }
        el.style.height = `${Math.max(0, nextH).toFixed(2)}px`
        rafRef.current = requestAnimationFrame(step)
      }
      rafRef.current = requestAnimationFrame(step)
    } else {
      const startH = heightRef.current ?? (el.getBoundingClientRect().height || inner.scrollHeight)
      if (reduced || startH <= 0 || typeof requestAnimationFrame !== 'function') {
        el.classList.remove('morphing')
        el.style.height = '0px'
        finishClose()
        return () => {
          cancelled = true
        }
      }
      el.classList.add('morphing')
      el.style.height = `${startH}px`
      heightRef.current = startH
      const startT = performance.now()
      const step = (now: number): void => {
        if (cancelled) return
        const p = Math.min(1, Math.max(0, (now - startT) / MORPH_MS))
        const nextH = startH * (1 - easeOutCubic(p))
        heightRef.current = nextH
        if (p >= 1) {
          el.classList.remove('morphing')
          el.style.height = '0px'
          heightRef.current = 0
          rafRef.current = 0
          setRendered(false)
          return
        }
        el.style.height = `${Math.max(0, nextH).toFixed(2)}px`
        rafRef.current = requestAnimationFrame(step)
      }
      rafRef.current = requestAnimationFrame(step)
    }
    return () => {
      cancelled = true
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current)
        rafRef.current = 0
      }
    }
  }, [open])

  if (!rendered) return null
  return (
    <div
      ref={panelRef}
      className={className ? `collapse-panel ${className}` : 'collapse-panel'}
      data-state={open ? 'open' : 'closed'}
      aria-hidden={!open || undefined}
    >
      <div ref={innerRef} className="collapse-inner">
        {children}
      </div>
    </div>
  )
}
