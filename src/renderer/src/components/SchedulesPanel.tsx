import { useState, useEffect } from 'react'
import type { Schedule, ScheduleInput, WorkState } from '../../../shared/work'
import type { SessionView } from '../../../shared/types'
import type { Dock } from './dev-dock'
import type { Run } from './WorkPanel'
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
type Frequency = 'once' | 'daily' | 'weekly' | 'cron'
function localTime(time: number): string {
  const date = new Date(time)
  return new Date(time - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
export function SchedulesPanel({
  dock,
  view,
  state,
  run,
  busy,
  zh,
  onActivate
}: {
  dock: Dock
  view: SessionView
  state: WorkState
  run: Run
  busy: boolean
  zh: boolean
  onActivate: (id: string) => void
}): React.JSX.Element {
  const [form, edit] = useState<ScheduleInput>()
  const [key, setKey] = useState<string>()
  const [freq, choose] = useState<Frequency>('daily')
  const [time, setTime] = useState('09:00')
  const [day, setDay] = useState('1')
  const [mounts, setMounts] = useState<string[]>([])
  const [skills, setSkills] = useState<string[]>([])
  const models = view.configOptions.find((o) => o.id === 'model')?.options ?? []
  const { api, id } = dock
  useEffect(() => {
    void api
      .sessionMcp(id)
      .then((rows) => setMounts(rows.filter((r) => !r.disabled).map((r) => r.id)))
      .catch(() => {})
    void api
      .extension({ kind: 'catalog', sessionId: id })
      .then((r) =>
        setSkills((r.skills ?? []).filter((s) => s.enabled && !s.issue).map((s) => s.name))
      )
      .catch(() => {})
  }, [api, id])
  const begin = (row?: Schedule): void => {
    setKey(row?.id)
    edit(row ?? blank)
    choose(row ? (row.once ? 'once' : 'cron') : 'daily')
    setDay('1')
    setTime('09:00')
  }
  const change = (v: Partial<ScheduleInput>): void => edit((old) => ({ ...(old ?? blank), ...v }))
  const date = (n?: number): string => (n ? new Date(n).toLocaleString() : '—')
  const submit = async (): Promise<void> => {
    if (!form) return
    const [h, m] = time.split(':').map(Number)
    const cron =
      freq === 'once'
        ? undefined
        : freq === 'cron'
          ? form.cron
          : [m, h, '*', '*', freq === 'weekly' ? day : '*'].join(' ')
    const value = { ...form, cron, once: freq === 'once' ? form.once : undefined }
    const result = await run({ kind: 'save', value, id: key })
    if (
      result?.schedules.some(
        (r) =>
          (key ? r.id === key : !state.schedules.some((x) => x.id === r.id)) &&
          r.name === value.name &&
          r.prompt === value.prompt &&
          r.enabled === value.enabled &&
          r.cron === value.cron &&
          r.once === value.once
      )
    )
      edit(undefined)
  }
  return (
    <>
      <h3>
        {zh ? '定时任务' : 'Scheduled tasks'}{' '}
        {!form && <button onClick={() => begin()}>{zh ? '＋ 新建' : '+ New'}</button>}
      </h3>
      {form ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <label>
            {zh ? '名称' : 'Name'}
            <input
              required
              maxLength={120}
              value={form.name}
              onChange={(e) => change({ name: e.target.value })}
            />
          </label>
          <label>
            {zh ? '任务内容' : 'Prompt'}
            <textarea
              required
              maxLength={12000}
              rows={4}
              value={form.prompt}
              onChange={(e) => change({ prompt: e.target.value })}
            />
          </label>
          <label>
            {zh ? '执行频率' : 'Frequency'}
            <select
              value={freq}
              onChange={(e) => {
                const f = e.target.value as Frequency
                choose(f)
                if (f === 'once' && !form.once) change({ once: Date.now() + 3600000 })
                if (f === 'cron' && !form.cron) change({ cron: blank.cron })
              }}
            >
              {(['once', 'daily', 'weekly', 'cron'] as const).map((f, i) => (
                <option key={f} value={f}>
                  {
                    (zh ? ['仅一次', '每天', '每周', 'Cron'] : ['Once', 'Daily', 'Weekly', 'Cron'])[
                      i
                    ]
                  }
                </option>
              ))}
            </select>
          </label>
          {freq === 'weekly' && (
            <select
              aria-label={zh ? '星期' : 'Weekday'}
              value={day}
              onChange={(e) => setDay(e.target.value)}
            >
              {(zh
                ? ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
                : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
              ).map((d, i) => (
                <option key={d} value={i}>
                  {d}
                </option>
              ))}
            </select>
          )}
          <label>
            {freq === 'cron' ? 'Cron' : zh ? '本地时间' : 'Local time'}
            {freq === 'once' ? (
              <input
                type="datetime-local"
                required
                value={form.once ? localTime(form.once) : ''}
                onChange={(e) => change({ once: Date.parse(e.target.value) })}
              />
            ) : freq === 'cron' ? (
              <input
                required
                value={form.cron ?? ''}
                placeholder="0 9 * * 1-5"
                onChange={(e) => change({ cron: e.target.value })}
              />
            ) : (
              <input type="time" required value={time} onChange={(e) => setTime(e.target.value)} />
            )}
          </label>
          <details>
            <summary>{zh ? '模型、权限与扩展' : 'Model, permissions and extensions'}</summary>
            <label>
              {zh ? '模型' : 'Model'}
              <select
                value={form.model ?? ''}
                onChange={(e) => change({ model: e.target.value || undefined })}
              >
                <option value="">{zh ? '默认' : 'Default'}</option>
                {models.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {zh ? '权限' : 'Permissions'}
              <select
                value={form.mode}
                onChange={(e) => change({ mode: e.target.value as ScheduleInput['mode'] })}
              >
                {(['default', 'plan', 'accept-edits'] as const).map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </label>
            {(['skills', 'mcp'] as const).map((k) => (
              <details key={k}>
                <summary>
                  {k === 'skills' ? 'Skills' : 'MCP'} · {form[k]?.length ?? 0}
                </summary>
                {[...new Set([...(k === 'skills' ? skills : mounts), ...(form[k] ?? [])])].map(
                  (name) => (
                    <label key={name}>
                      <input
                        type="checkbox"
                        checked={form[k]?.includes(name) ?? false}
                        onChange={(e) =>
                          change({
                            [k]: e.target.checked
                              ? [...(form[k] ?? []), name]
                              : form[k]?.filter((n) => n !== name)
                          })
                        }
                      />
                      {name}
                    </label>
                  )
                )}
              </details>
            ))}
          </details>
          <label>
            <input
              type="checkbox"
              checked={form.catchUp}
              onChange={(e) => change({ catchUp: e.target.checked })}
            />
            {zh ? '错过时补跑一次（最近 7 天）' : 'Catch up once within seven days'}
          </label>
          <label>
            <input
              type="checkbox"
              checked={form.enabled}
              onChange={(e) => change({ enabled: e.target.checked })}
            />
            {zh ? '启用定时执行' : 'Enable schedule'}
          </label>
          <button className="primary" disabled={busy} type="submit">
            {zh ? '保存' : 'Save'}
          </button>
          <button type="button" onClick={() => edit(undefined)}>
            {zh ? '取消' : 'Cancel'}
          </button>
        </form>
      ) : (
        <>
          <p>
            {zh
              ? '仅在应用运行时执行，使用本机时区。'
              : 'Runs while the app is open, in local time.'}
          </p>
          {state.schedules.map((row) => (
            <section key={row.id}>
              <b>{row.name}</b>
              <p>
                {row.enabled ? date(row.next) : zh ? '已暂停' : 'Paused'} ·{' '}
                {row.cron ?? date(row.once)}
              </p>
              <button disabled={busy} onClick={() => void run({ kind: 'run', id: row.id })}>
                {zh ? '立即运行' : 'Run now'}
              </button>
              <button
                disabled={busy}
                onClick={() => void run({ kind: 'enable', enabled: !row.enabled, id: row.id })}
              >
                {row.enabled ? (zh ? '暂停' : 'Pause') : zh ? '启用' : 'Enable'}
              </button>
              <button onClick={() => begin(row)}>{zh ? '编辑' : 'Edit'}</button>
              <button disabled={busy} onClick={() => void run({ kind: 'delete', id: row.id })}>
                {zh ? '删除' : 'Delete'}
              </button>
              {!!row.history.length && (
                <details>
                  <summary>{zh ? '执行记录' : 'Run history'}</summary>
                  {row.history.map((r, i) => (
                    <p key={i}>
                      {date(r.time)} · {r.status}{' '}
                      {r.session && state.sessions.some((s) => s.id === r.session) && (
                        <button onClick={() => onActivate(r.session!)}>
                          {zh ? '查看会话' : 'View session'}
                        </button>
                      )}
                    </p>
                  ))}
                </details>
              )}
            </section>
          ))}
        </>
      )}
    </>
  )
}
