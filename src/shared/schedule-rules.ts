import { Cron } from 'croner'
import type { ScheduleInput } from './work'

export function nextTime(
  rule: Pick<ScheduleInput, 'once' | 'cron'>,
  now: number
): number | undefined {
  if (rule.once !== undefined) {
    if (!Number.isSafeInteger(rule.once) || rule.once > 8640000000000000 || rule.cron !== undefined)
      throw Error('SCHEDULE_DATE')
    return rule.once > now ? rule.once : undefined
  }
  if (
    typeof rule.cron !== 'string' ||
    rule.cron.length > 128 ||
    rule.cron.trim().split(/\s+/).length !== 5 ||
    !/^[\d,*/\- ]+$/.test(rule.cron)
  )
    throw Error('SCHEDULE_CRON')
  try {
    const next = new Cron(rule.cron).nextRun(new Date(now))?.getTime()
    if (next) return next
  } catch {
    // The renderer and the host both report the same error for an invalid field.
  }
  throw Error('SCHEDULE_CRON')
}
function validList(v: unknown): v is string[] | undefined {
  return (
    v === undefined ||
    (Array.isArray(v) &&
      v.length <= 64 &&
      v.every((s) => typeof s === 'string' && /^[A-Za-z0-9_.:-]{1,128}$/.test(s)))
  )
}
export function validateSchedule(rule: ScheduleInput): void {
  if (
    !rule ||
    typeof rule.name !== 'string' ||
    !rule.name.trim() ||
    rule.name.length > 120 ||
    typeof rule.prompt !== 'string' ||
    !rule.prompt.trim() ||
    rule.prompt.length > 12000 ||
    !['default', 'plan', 'accept-edits'].includes(rule.mode) ||
    typeof rule.enabled !== 'boolean' ||
    typeof rule.catchUp !== 'boolean' ||
    !validList(rule.mcp) ||
    !validList(rule.skills) ||
    (rule.model !== undefined && (typeof rule.model !== 'string' || rule.model.length > 160))
  )
    throw Error('SCHEDULE_INPUT')
}

export function describeSchedule(rule: Pick<ScheduleInput, 'once' | 'cron'>, zh: boolean): string {
  if (rule.once) return (zh ? '仅一次 · ' : 'Once · ') + scheduleTime(rule.once, zh)
  const match = rule.cron?.match(/^(\d{1,2}) (\d{1,2}) \* \* (\*|[0-6]|1-5)$/)
  if (!match) return rule.cron ?? '—'
  const [, minute, hour, day] = match
  const days = zh
    ? ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
    : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  const period =
    day === '*'
      ? zh
        ? '每天'
        : 'Daily'
      : day === '1-5'
        ? zh
          ? '周一至周五'
          : 'Mon–Fri'
        : (zh ? '每' : 'Every ') + days[Number(day)]
  return period + ' ' + hour.padStart(2, '0') + ':' + minute.padStart(2, '0')
}

export function scheduleTime(ms: number, zh: boolean): string {
  return new Date(ms).toLocaleString(zh ? 'zh-CN' : 'en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  })
}
