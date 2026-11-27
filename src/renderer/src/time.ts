import { translate, type Lang } from './i18n'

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
