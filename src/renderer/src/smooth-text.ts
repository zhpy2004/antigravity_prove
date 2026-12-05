import { useEffect, useLayoutEffect, useRef, useState } from 'react'

/** How long a newly arrived batch of text takes to be shown in full, and the tick between steps. */
export const SMOOTH_MS = 300
const TICK_MS = 16

function reducedMotion(): boolean {
  try {
    return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
  } catch {
    return false
  }
}

/**
 * agy streams a reply in batches. While `live`, the text shown grows toward `text` over about
 * SMOOTH_MS instead of jumping a whole batch at once; when not live (the turn ended, an older
 * reply, reduced motion) it is the full text at once. Never shows more than `text`, and a text
 * that is not a continuation of what is shown (an edit, a reload) is shown in full.
 */
export function useSmoothText(text: string, live: boolean): string {
  const smooth = live && !reducedMotion()
  const [shown, setShown] = useState(() => (smooth ? '' : text))
  const target = useRef(text)
  const shownRef = useRef(shown)
  useLayoutEffect(() => {
    target.current = text
    shownRef.current = shown
  })

  const continues = text.startsWith(shown)
  const behind = smooth && continues && shown.length < text.length

  useEffect(() => {
    if (!behind) return
    // Each new batch starts a fresh ramp from what is on screen to the new end.
    const started = Date.now()
    const from = shownRef.current.length
    const timer = setInterval(() => {
      const goal = target.current
      const cur = shownRef.current
      if (!goal.startsWith(cur)) {
        clearInterval(timer)
        return
      }
      const f = Math.min(1, (Date.now() - started) / SMOOTH_MS)
      const n = Math.max(cur.length + 1, Math.round(from + (goal.length - from) * f))
      const next = goal.slice(0, Math.min(goal.length, n))
      shownRef.current = next
      setShown(next)
      if (next.length >= goal.length) clearInterval(timer)
    }, TICK_MS)
    return () => clearInterval(timer)
  }, [behind, text.length])

  return smooth && continues ? shown : text
}
