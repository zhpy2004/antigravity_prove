import { translate, type Lang, type Translate } from './i18n'

/** Compact age for the sidebar: "now", "5m", "9h", "4d", "8w" (or "刚刚", "5 分钟", …). */
export function relativeTime(
  iso: string | undefined,
  now: number = Date.now(),
  lang: Lang = 'en'
): string {
  const t = translate(lang)
  if (!iso) return ''
  const at = Date.parse(iso)
  if (Number.isNaN(at)) return ''
  const s = Math.max(0, Math.round((now - at) / 1000))
  if (s < 60) return t('timeNow')
  const m = Math.floor(s / 60)
  if (m < 60) return t('timeMinutes', { n: m })
  const h = Math.floor(m / 60)
  if (h < 24) return t('timeHours', { n: h })
  const d = Math.floor(h / 24)
  if (d < 7) return t('timeDays', { n: d })
  return t('timeWeeks', { n: Math.floor(d / 7) })
}

/** "6d 2h" / "3h 5m" / "12m" until a reset. */
export function formatUntil(ms: number, t: Translate): string {
  const mins = Math.max(0, Math.floor(ms / 60_000))
  const d = Math.floor(mins / 1440)
  const h = Math.floor((mins % 1440) / 60)
  const m = mins % 60
  if (d > 0) return t('durDH', { d, h })
  if (h > 0) return t('durHM', { h, m })
  return t('durM', { m })
}

/** Local "HH:MM" clock time for compact status timestamps. */
export function formatClockHHMM(ts: number): string {
  const d = new Date(ts)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
