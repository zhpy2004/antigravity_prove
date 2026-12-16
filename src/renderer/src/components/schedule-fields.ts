import type { Schedule, ScheduleInput } from '../../../shared/work'
import { nextTime } from '../../../shared/schedule-rules'

export function upcoming(rule: Pick<ScheduleInput, 'once' | 'cron'>): number | undefined {
  try {
    return nextTime(rule, Date.now())
  } catch {
    return undefined
  }
}

export function controls(row: Schedule): {
  freq: 'once' | 'weekly' | 'daily' | 'cron'
  time: string
  day: string
} {
  const m = row.cron?.match(/^(\d{1,2}) (\d{1,2}) \* \* (\*|[0-6])$/)
  if (!m) return { freq: row.once ? 'once' : 'cron', time: '09:00', day: '1' }
  return {
    freq: m[3] === '*' ? 'daily' : 'weekly',
    time: m[2].padStart(2, '0') + ':' + m[1].padStart(2, '0'),
    day: m[3] === '*' ? '1' : m[3]
  }
}

const blank: ScheduleInput = {
  name: '',
  prompt: '',
  cron: '0 9 * * *',
  enabled: false,
  catchUp: false,
  mode: 'default',
  skills: [],
  mcp: []
}

export interface ScheduleDraft {
  key?: string
  instance: string
  form: ScheduleInput
  freq: 'once' | 'daily' | 'weekly' | 'cron'
  day: string
  time: string
  expanded: boolean
}
export function newDraft(row?: Schedule, text = ''): ScheduleDraft {
  const initial = row && controls(row)
  const name = Array.from(text.trim().split(/[，。！？,\n]/)[0])
    .slice(0, 24)
    .join('')
  return {
    key: row?.id,
    instance: crypto.randomUUID(),
    form: row ?? { ...blank, name, prompt: text },
    expanded: false,
    freq: initial?.freq ?? 'daily',
    time: initial?.time ?? '09:00',
    day: initial?.day ?? '1'
  }
}
