import { Cron } from 'croner'
import { readFileSync, writeFileSync, renameSync, existsSync, realpathSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import {
  WORK_MODEL_UNAVAILABLE,
  parseUnavailableModelError,
  type Schedule,
  type ScheduleInput
} from '../shared/work'
export function nextTime(
  rule: Pick<ScheduleInput, 'once' | 'cron'>,
  now: number
): number | undefined {
  if (rule.once !== undefined) {
    if (!Number.isSafeInteger(rule.once) || rule.once > 8640000000000000 || rule.cron)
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
  const next = new Cron(rule.cron).nextRun(new Date(now))?.getTime()
  if (!next) throw Error('SCHEDULE_CRON')
  return next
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
export class Schedules {
  rows: Schedule[] = []
  private busy = new Set<string>()
  constructor(
    private file: string,
    private execute: (row: Schedule) => Promise<string>,
    private now: () => number = Date.now
  ) {
    if (existsSync(file)) {
      const rows = JSON.parse(readFileSync(file, 'utf8'))
      if (!Array.isArray(rows)) throw Error('SCHEDULE_STORAGE')
      for (const row of rows) {
        validateSchedule(row)
        if (
          typeof row.id !== 'string' ||
          typeof row.parent !== 'string' ||
          typeof row.cwd !== 'string' ||
          !Array.isArray(row.history)
        )
          throw Error('SCHEDULE_STORAGE')
        nextTime(row, this.now())
        for (const h of row.history)
          if (h.status === 'running' || h.status === 'starting') h.status = 'interrupted'
      }
      this.rows = rows
    }
  }
  persist(): void {
    const temp = this.file + '.tmp'
    writeFileSync(temp, JSON.stringify(this.rows, null, 2), { mode: 0o600 })
    renameSync(temp, this.file)
  }
  find(id: string, cwd: string): Schedule {
    const row = this.rows.find((t) => t.id === id && t.cwd === realpathSync(cwd))
    if (!row) throw Error('SCHEDULE_MISSING')
    return row
  }
  save(parent: string, cwd: string, value: ScheduleInput, id?: string): Schedule {
    validateSchedule(value)
    const next = nextTime(value, this.now())
    if (!next) throw Error('SCHEDULE_DATE')
    const old = id ? this.find(id, cwd) : undefined
    if (old && this.busy.has(old.id)) throw Error('SCHEDULE_BUSY')
    const row: Schedule = {
      ...value,
      id: old?.id ?? randomUUID(),
      parent,
      cwd: realpathSync(cwd),
      next,
      history: old?.history ?? []
    }
    const prev = this.rows
    this.rows = [row, ...this.rows.filter((x) => x !== old)]
    try {
      this.persist()
    } catch (e) {
      this.rows = prev
      throw e
    }
    return row
  }
  remove(row: Schedule): void {
    if (this.busy.has(row.id)) throw Error('SCHEDULE_BUSY')
    const prev = this.rows
    this.rows = this.rows.filter((r) => r !== row)
    try {
      this.persist()
    } catch (e) {
      this.rows = prev
      throw e
    }
  }
  async run(row: Schedule, due = false): Promise<void> {
    if (
      !this.rows.includes(row) ||
      this.busy.has(row.id) ||
      row.history.some((x) => x.status === 'running')
    )
      throw Error('SCHEDULE_BUSY')
    const time = this.now()
    if (due) {
      if (!row.enabled || !row.next || row.next > time) return
      const missed = time - row.next > 90000
      const withinWeek = row.next >= time - 7 * 86400000
      row.next = nextTime(row, time)
      if (!row.next) row.enabled = false
      if (
        missed &&
        (!row.catchUp ||
          (!withinWeek &&
            (!row.cron ||
              !((nextTime({ cron: row.cron }, time - 7 * 86400000) ?? Infinity) <= time))))
      ) {
        this.persist()
        return
      }
    }
    this.busy.add(row.id)
    const entry: Schedule['history'][number] = { time, status: 'starting' }
    row.history = [entry, ...row.history].slice(0, 40)
    try {
      this.persist()
      if (realpathSync(row.cwd) !== row.cwd) throw Error('SCHEDULE_FOLDER')
      entry.session = await this.execute(row)
      entry.status = 'running'
    } catch (e) {
      entry.status = 'failed'
      const unavailableModel = parseUnavailableModelError(e)
      if (unavailableModel) {
        entry.error = WORK_MODEL_UNAVAILABLE
        entry.model = unavailableModel
      }
      throw e
    } finally {
      this.busy.delete(row.id)
      this.persist()
    }
  }
  finish(id: string, status: string): void {
    for (const row of this.rows) {
      const entry = row.history.find((x) => x.session === id && x.status === 'running')
      if (entry) {
        entry.status = status
        this.persist()
      }
    }
  }
  async tick(): Promise<void> {
    for (const row of this.rows) {
      if (row.enabled && row.next && row.next <= this.now())
        await this.run(row, true).catch(() => {})
    }
  }
}
