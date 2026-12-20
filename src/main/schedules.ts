import { retryFileOp } from './file-retry'
import { readFileSync, writeFileSync, renameSync, existsSync, realpathSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import {
  WORK_MODEL_UNAVAILABLE,
  parseUnavailableModelError,
  type Schedule,
  type ScheduleInput
} from '../shared/work'
import { nextTime, validateSchedule } from '../shared/schedule-rules'
export { nextTime, validateSchedule } from '../shared/schedule-rules'

/** Include every execution field, never client-supplied approval or run metadata. */
function settings(value: ScheduleInput): Omit<ScheduleInput, 'enabled'> {
  const { name, prompt, cron, once, catchUp, model, mode, mcp, skills } = value
  return { name, prompt, cron, once, catchUp, model, mode, mcp, skills }
}

export function alreadyApproved(old: Schedule | undefined, value: ScheduleInput): boolean {
  return (
    !!old &&
    (old.approved === true || old.enabled) &&
    JSON.stringify(settings(old)) === JSON.stringify(settings(value))
  )
}

export class Schedules {
  rows: Schedule[] = []
  private busy = new Set<string>()
  constructor(
    private file: string,
    private execute: (row: Schedule, started: (session: string) => void) => Promise<string>,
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
    retryFileOp(() => renameSync(temp, this.file))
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
      ...settings(value),
      enabled: value.enabled,
      approved: value.enabled || alreadyApproved(old, value),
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
      // Bind before send: a very fast completion (or RPC error) can beat the launch promise.
      const started = (session: string): void => {
        entry.session = session
        entry.status = 'running'
      }
      const session = await this.execute(row, started)
      if (!entry.session) started(session)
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
