import { useEffect, useState } from 'react'

/** Windows narrower than this (px) hide the session rail by default. */
export const NARROW_RAIL_MAX = 1100

function query(maxWidth: number): MediaQueryList | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return null
  // Just under the limit, so a width of exactly `maxWidth` counts as wide.
  return window.matchMedia(`(max-width: ${maxWidth - 0.02}px)`)
}

/** True while the window's inner width is below `maxWidth`. */
export function useNarrow(maxWidth: number): boolean {
  const [narrow, setNarrow] = useState<boolean>(() => query(maxWidth)?.matches ?? false)
  useEffect(() => {
    const mq = query(maxWidth)
    if (!mq) return
    const update = (): void => setNarrow(mq.matches)
    update()
    mq.addEventListener('change', update)
    return () => mq.removeEventListener('change', update)
  }, [maxWidth])
  return narrow
}
