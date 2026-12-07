import { useEffect, useState } from 'react'
import type { Translate } from '../i18n'

export function useElapsed(start?: number): number {
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    if (start === undefined) return
    const tick = (): void => setSeconds(Math.max(0, Math.floor((Date.now() - start) / 1000)))
    tick()
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [start])
  return seconds
}

export function formatElapsed(s: number, t: Translate): string {
  return s < 60 ? t('seconds', { s }) : t('minutesSeconds', { m: Math.floor(s / 60), s: s % 60 })
}
