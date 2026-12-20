import { ScheduleContext } from './schedule-context'
import { useContext, useId, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react'
import {
  WORK_MODEL_UNAVAILABLE,
  parseUnavailableModelError,
  type Schedule,
  type ScheduleInput,
  type WorkState
} from '../../../shared/work'
import type { ConfigOption, SessionSummary } from '../../../shared/types'
import type { Run } from './WorkPanel'
import { Icon } from './Icon'
import { upcoming } from './schedule-fields'
import { describeSchedule as readable, scheduleTime as when } from '../../../shared/schedule-rules'
import './schedules.css'

function dateLabel(ms: number, zh: boolean): string {
  if (!zh) return when(ms, false)
  const date = new Date(ms)
  const day = date.toLocaleDateString('zh-CN', { weekday: 'short' })
  const time = date.toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  })
  const year = date.getFullYear() === new Date().getFullYear() ? '' : date.getFullYear() + ' 年 '
  return year + (date.getMonth() + 1) + ' 月 ' + date.getDate() + ' 日（' + day + '）' + time
}

type ListProps = {
  state: WorkState
  zh: boolean
  busy: boolean
  begin(row?: Schedule): void
  onActivate(id: string): void
  run: Run
  isModelUnavailable(model?: string): boolean
  reselectModel(row: Schedule): void
}

// The extra glyphs follow Icon's 24-unit stroke grid.
const paths = {
  calendar:
    'M4 9h16M8 3v4m8-4v4M10 20H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v4M8 13h.1m3.9 0h.1m-4 3.5h.1M22 17.5a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0M17.5 15v2.5l1.6 1',
  play: 'M6 5.4c0-1 .9-1.5 1.8-1L19 11c.9.5.9 1.5 0 2L7.8 19.6c-.9.5-1.8 0-1.8-1z',
  history: 'M3 11a9 9 0 1 1 2.4 7.2M3 5v6h6m3-4v5l3.5 2',
  sliders:
    'M4 7h3m5 0h8M4 17h9m5 0h2M12 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0M18 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0',
  back: 'M20 12H4m7-7-7 7 7 7'
}

function Glyph({
  name,
  size = 16
}: {
  name: keyof typeof paths
  size?: number
}): React.JSX.Element {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={paths[name]} />
    </svg>
  )
}

// Reflect only rules that map unambiguously to a repeating calendar week.
function Week({ cron, zh }: { cron?: string; zh: boolean }): React.JSX.Element | null {
  const days = cron?.trim().match(/^\d{1,2} \d{1,2} \* \* (\*|[0-6]|1-5)$/)?.[1]
  if (!days) return null
  return (
    <span className="sc-week" aria-hidden="true">
      {Array.from(zh ? '一二三四五六日' : 'MTWTFSS', (letter, i) => {
        const on = days === '*' || (days === '1-5' ? i < 5 : (i + 1) % 7 === Number(days))
        return (
          <span className={on ? 'sc-day' : undefined} key={i}>
            {letter}
          </span>
        )
      })}
    </span>
  )
}

function History({
  row,
  zh,
  state,
  onActivate,
  reselectModel
}: Pick<ListProps, 'zh' | 'state' | 'onActivate' | 'reselectModel'> & {
  row: Schedule
}): React.JSX.Element | null {
  const context = useContext(ScheduleContext)
  const saved = (id: string): SessionSummary | undefined =>
    context?.rows.find((r) => r.sessionId === id && !r.archivedAt && r.worktree !== 'removed')
  if (!row.history.length) return null
  const statuses: Record<string, string> = {
    done: '已完成',
    running: '运行中',
    starting: '启动中',
    failed: '运行失败',
    interrupted: '已中断',
    stopped: '已停止'
  }
  return (
    <details className="sc-history">
      <summary>
        <Glyph name="history" />
        {zh ? '执行记录' : 'Run history'}
        <span>{row.history.length}</span>
        <Icon name="chevronDown" className="sc-caret" size={15} />
      </summary>
      {row.history.map((r, index) => {
        const missingModel =
          r.error === WORK_MODEL_UNAVAILABLE
            ? (r.model ?? row.model ?? '')
            : parseUnavailableModelError(r.error)
        if (missingModel !== null)
          return (
            <div className="sched-history-row failed" key={r.session ?? index}>
              <Icon name="alert" size={14} />
              <div className="sched-history-body">
                <div className="sched-history-title">
                  <strong>{zh ? '运行已中止：模型不可用' : 'Aborted: model unavailable'}</strong>
                  <span className="sched-history-time">{dateLabel(r.time, zh)}</span>
                </div>
                <div className="sched-history-err">
                  {zh
                    ? `指定模型 ${missingModel} 已下线或更名，未消耗配额，请重新选择可用模型。`
                    : `Configured model ${missingModel} was retired or renamed (zero quota spent). Please select an available model.`}
                </div>
                <div className="sched-history-code">
                  {missingModel
                    ? `${WORK_MODEL_UNAVAILABLE}: ${missingModel}`
                    : WORK_MODEL_UNAVAILABLE}
                </div>
              </div>
              <button type="button" onClick={() => reselectModel(row)}>
                {zh ? '重选模型' : 'Reselect model'}
              </button>
            </div>
          )
        const { time, session, status } = r
        return (
          <div className="sc-event" key={session ?? index}>
            <span className="sc-result" data-state={status}>
              {zh ? (statuses[status] ?? status) : status}
            </span>
            <time dateTime={new Date(time).toISOString()}>{dateLabel(time, zh)}</time>
            {session && (state.sessions.some((s) => s.id === session) || saved(session)) && (
              <button
                type="button"
                className="sc-link"
                onClick={() => {
                  const found = saved(session)
                  if (found && context) context.select(found)
                  else onActivate(session)
                }}
              >
                {zh ? '查看会话' : 'View session'}
                <Icon name="external" size={14} />
              </button>
            )}
          </div>
        )
      })}
    </details>
  )
}

function Task({
  row,
  zh,
  busy,
  begin,
  run,
  state,
  onActivate,
  isModelUnavailable,
  reselectModel
}: ListProps & { row: Schedule }): React.JSX.Element {
  const heading = useId()
  const running = row.history.some((h) => h.status === 'running' || h.status === 'starting')
  return (
    <section className="sc-task" aria-labelledby={heading}>
      <div className="sc-task-head">
        <span className="sc-avatar">
          <Glyph name="calendar" size={23} />
        </span>
        <div className="sc-title">
          <div className="sc-name">
            <h4 id={heading}>{row.name}</h4>
            <span className="sc-status" data-on={row.enabled}>
              {row.enabled ? (zh ? '已启用' : 'Enabled') : zh ? '已暂停' : 'Paused'}
            </span>
            {isModelUnavailable(row.model) && (
              <span className="sched-tag bad">
                <Icon name="alert" size={12} />
                <span>{zh ? '模型不可用' : 'Model unavailable'}</span>
              </span>
            )}
          </div>
          <p className="sc-prompt">{row.prompt}</p>
        </div>
        <label
          className="sc-power"
          title={row.enabled ? (zh ? '暂停' : 'Pause') : zh ? '启用' : 'Enable'}
        >
          <input
            className="switch"
            type="checkbox"
            role="switch"
            aria-label={zh ? '启用定时执行' : 'Enable schedule'}
            checked={row.enabled}
            disabled={busy}
            onChange={(e) => void run({ kind: 'enable', id: row.id, enabled: e.target.checked })}
          />
        </label>
      </div>
      <div className="sc-time-row">
        <div>
          <div className="sc-pattern">
            <Icon name="clock" size={16} />
            {readable(row, zh)}
          </div>
          {row.enabled && row.next && (
            <p className="sc-next">
              {zh ? '下次运行' : 'Next run'} {dateLabel(row.next, zh)}
            </p>
          )}
        </div>
        <Week cron={row.cron} zh={zh} />
      </div>
      <div className="sc-actions">
        <button
          type="button"
          className="sc-run"
          disabled={busy || running}
          onClick={() => void run({ kind: 'run', id: row.id })}
        >
          {running ? <Icon name="activity" size={15} /> : <Glyph name="play" size={15} />}
          {running ? (zh ? '运行中' : 'Running') : zh ? '立即运行' : 'Run now'}
        </button>
        <button type="button" className="sc-edit" onClick={() => begin(row)}>
          <Icon name="pencil" size={15} />
          {zh ? '编辑' : 'Edit'}
        </button>
        <button
          type="button"
          className="sc-delete"
          disabled={busy}
          aria-label={zh ? '删除' : 'Delete'}
          title={zh ? '删除任务' : 'Delete task'}
          onClick={() => void run({ kind: 'delete', id: row.id })}
        >
          <Icon name="trash" size={16} />
        </button>
      </div>
      <History {...{ row, zh, state, onActivate, reselectModel }} />
    </section>
  )
}

export function ScheduleList(props: ListProps): React.JSX.Element {
  const { zh, state, begin } = props
  return (
    <div className="sc-page sc-list">
      <header className="sc-head">
        <h3>{zh ? '定时任务' : 'Scheduled tasks'}</h3>
        <button className="btn primary sc-create" type="button" onClick={() => begin()}>
          <Icon name="plus" size={16} />
          {zh ? '新建任务' : 'New task'}
        </button>
      </header>
      <p className="sc-subtitle">
        {zh
          ? '任务在当前项目中共享，每次运行会新建会话。'
          : 'Tasks are shared across this project. Each run opens a new conversation.'}
      </p>
      {state.schedules.map((row) => (
        <Task key={row.id} {...props} row={row} />
      ))}
      {!state.schedules.length && (
        <div className="sc-empty">
          <Glyph name="calendar" size={30} />
          <strong>{zh ? '暂无定时任务' : 'No scheduled tasks'}</strong>
          <p>
            {zh
              ? '也可以对 Agent 说「创建定时任务，每个工作日 18 点总结项目改动」。新任务默认暂停。'
              : 'Try asking your agent to schedule a project summary at 6 pm on weekdays. New tasks start paused.'}
          </p>
        </div>
      )}
      <p className="sc-hint">
        <Icon name="info" size={15} />
        {zh
          ? '按本地时间运行，仅在应用打开时执行。'
          : 'Tasks use local time and run while the app is open.'}
      </p>
    </div>
  )
}

type Frequency = 'once' | 'daily' | 'weekly' | 'cron'
type EditorProps = {
  form: ScheduleInput
  rule: ScheduleInput
  editing: boolean
  zh: boolean
  busy: boolean
  freq: Frequency
  choose(value: Frequency): void
  day: string
  setDay(value: string): void
  time: string
  setTime(value: string): void
  localTime(value: number): string
  change(value: Partial<ScheduleInput>): void
  models: ConfigOption['options']
  skills: string[]
  mounts: string[]
  expanded: boolean
  expand(value: boolean): void
  invalidModel: boolean
  modelSelectRef: RefObject<HTMLSelectElement | null>
  cancel(): void
  submit(): Promise<void>
}

function Select({
  name,
  value,
  choose,
  children
}: {
  name: string
  value: string
  choose(value: string): void
  children: ReactNode
}): React.JSX.Element {
  return (
    <label className="sc-field">
      {name}
      <span className="sc-select">
        <select value={value} onChange={(e) => choose(e.target.value)}>
          {children}
        </select>
        <Icon name="chevronDown" size={15} />
      </span>
    </label>
  )
}

function oneHourFromNow(): number {
  return (Math.floor(Date.now() / 60000) + 60) * 60000
}

function Timing({
  zh,
  form,
  rule,
  freq,
  choose,
  day,
  setDay,
  time,
  setTime,
  localTime,
  change
}: EditorProps): React.JSX.Element {
  const group = useId()
  const next = upcoming(rule)
  const titles = zh ? ['仅一次', '每天', '每周', 'Cron'] : ['Once', 'Daily', 'Weekly', 'Cron']
  const weekdays = zh
    ? ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
    : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  const error =
    freq === 'cron'
      ? zh
        ? '请检查五段 Cron 表达式'
        : 'Check the five-field Cron expression'
      : freq === 'once'
        ? zh
          ? '请选择未来的时间'
          : 'Choose a future time'
        : zh
          ? '请选择运行时间'
          : 'Choose a time'
  function pick(value: Frequency): void {
    if (value === 'once' && !form.once) change({ once: oneHourFromNow() })
    if (value === 'cron') {
      if ((freq === 'daily' || freq === 'weekly') && time) change({ cron: rule.cron })
      else if (!form.cron) change({ cron: '0 9 * * *' })
    }
    choose(value)
  }
  const validation = { 'aria-invalid': !next || undefined, 'aria-describedby': group + '-next' }
  return (
    <div className="sc-timing">
      <div className="sc-rule" data-freq={freq}>
        <fieldset>
          <legend>{zh ? '执行频率' : 'Frequency'}</legend>
          <div className="sc-frequency">
            {(['once', 'daily', 'weekly', 'cron'] as const).map((key, i) => (
              <label key={key}>
                <input
                  type="radio"
                  name={group}
                  value={key}
                  checked={freq === key}
                  onChange={() => pick(key)}
                />
                <span>{titles[i]}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="sc-fields">
          {freq === 'weekly' && (
            <Select name={zh ? '星期' : 'Weekday'} value={day} choose={setDay}>
              {weekdays.map((text, i) => (
                <option value={i} key={i}>
                  {text}
                </option>
              ))}
            </Select>
          )}
          <label className="sc-field">
            {freq === 'cron'
              ? zh
                ? 'Cron 表达式'
                : 'Cron expression'
              : zh
                ? '本地时间'
                : 'Local time'}
            {freq === 'once' ? (
              <input
                type="datetime-local"
                required
                value={form.once ? localTime(form.once) : ''}
                {...validation}
                onChange={(e) => change({ once: Date.parse(e.target.value) })}
              />
            ) : freq === 'cron' ? (
              <input
                required
                className="sc-cron"
                placeholder="0 9 * * 1-5"
                value={form.cron ?? ''}
                {...validation}
                spellCheck={false}
                autoComplete="off"
                onChange={(e) => change({ cron: e.target.value })}
              />
            ) : (
              <input
                type="time"
                required
                value={time}
                {...validation}
                onChange={(e) => setTime(e.target.value)}
              />
            )}
          </label>
        </div>
      </div>
      <div className="sc-preview">
        {freq === 'cron' && next && readable(rule, zh) !== rule.cron && (
          <span className="sc-translation">{readable(rule, zh)}</span>
        )}
        <span id={group + '-next'} role="status" className={'sc-when' + (!next ? ' sc-error' : '')}>
          <Icon name={next ? 'clock' : 'alert'} size={15} />
          {next ? (
            <span>
              {zh
                ? form.enabled
                  ? '下次运行'
                  : '启用后首次运行'
                : form.enabled
                  ? 'Next run'
                  : 'First run if enabled'}{' '}
              <time dateTime={new Date(next).toISOString()}>{dateLabel(next, zh)}</time>
            </span>
          ) : (
            error
          )}
        </span>
      </div>
      <label className="sc-catchup">
        <span>
          {zh ? '错过时补跑一次' : 'Catch up on a missed run'}
          <small>{zh ? '仅限最近 7 天' : 'Within 7 days'}</small>
        </span>
        <input
          type="checkbox"
          className="switch"
          role="switch"
          checked={form.catchUp}
          onChange={(e) => change({ catchUp: e.target.checked })}
        />
      </label>
    </div>
  )
}

function Extensions({
  form,
  zh,
  change,
  skills,
  mounts,
  models,
  expanded,
  expand,
  invalidModel,
  modelSelectRef
}: EditorProps): React.JSX.Element {
  const modes = zh ? ['默认', '计划', '自动接受编辑'] : ['Default', 'Plan', 'Accept edits']
  const errorId = useId()
  return (
    <details
      className="sc-options"
      open={expanded}
      onToggle={(e) => {
        const element = e.currentTarget
        if (element.open && !expanded) element.scrollIntoView({ block: 'nearest' })
        expand(element.open)
      }}
    >
      <summary>
        <Glyph name="sliders" size={17} />
        {zh ? '模型、权限与扩展' : 'Model, permissions and extensions'}
        <Icon name="chevronDown" size={16} className="sc-caret" />
      </summary>
      <div className="sc-options-body">
        <label className={`sc-field sched-model-field${invalidModel ? ' invalid' : ''}`}>
          <span className="sched-label-row">
            <span>{zh ? '模型' : 'Model'}</span>
            {invalidModel ? (
              <span className="sched-tag bad">
                <Icon name="alert" size={12} />
                <span>{zh ? '已下线' : 'Retired'}</span>
              </span>
            ) : form.model && models.length > 0 ? (
              <span className="sched-tag ok">
                <Icon name="check" size={12} />
                <span>{zh ? '可用' : 'Available'}</span>
              </span>
            ) : null}
          </span>
          <span className="sc-select">
            <select
              ref={modelSelectRef}
              value={form.model ?? ''}
              aria-invalid={invalidModel}
              aria-describedby={invalidModel ? errorId : undefined}
              onChange={(e) => change({ model: e.target.value || undefined })}
            >
              <option value="">{zh ? '默认模型' : 'Default model'}</option>
              {invalidModel && form.model && (
                <option value={form.model}>
                  {form.model}
                  {zh ? '（已不可用）' : ' (unavailable)'}
                </option>
              )}
              {models.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.name}
                </option>
              ))}
            </select>
            <Icon name="chevronDown" size={15} />
          </span>
        </label>
        {invalidModel && form.model && (
          <div className="sched-field-error" id={errorId} role="alert">
            <Icon name="alert" size={14} />
            <span>
              <strong>{form.model}</strong>{' '}
              {zh
                ? '已不在当前 agy 核心提供的模型列表中。定时任务不会静默切换模型，请重新选择一个可用模型（或选“默认”）后再运行。'
                : 'is no longer offered by agy Core. Scheduled tasks never switch models silently — reselect a live model (or Default) before running.'}
            </span>
          </div>
        )}
        <Select
          name={zh ? '权限' : 'Permissions'}
          value={form.mode}
          choose={(mode) => change({ mode: mode as ScheduleInput['mode'] })}
        >
          {(['default', 'plan', 'accept-edits'] as const).map((key, i) => (
            <option value={key} key={key}>
              {modes[i]}
            </option>
          ))}
        </Select>
        {(['skills', 'mcp'] as const).map((kind) => {
          const selected = form[kind] ?? []
          const available = [...new Set([...(kind === 'skills' ? skills : mounts), ...selected])]
          return (
            <details key={kind} className="sc-resources">
              <summary>
                <Icon name={kind === 'skills' ? 'puzzle' : 'server'} size={15} />
                {kind === 'skills' ? 'Skills' : 'MCP'}
                <span>{selected.length}</span>
                <Icon name="chevronDown" size={14} className="sc-caret" />
              </summary>
              {available.length === 0 && <p>{zh ? '暂无可用项' : 'None available'}</p>}
              {available.map((name) => (
                <label key={name}>
                  <input
                    type="checkbox"
                    checked={selected.includes(name)}
                    onChange={(e) =>
                      change({
                        [kind]: e.target.checked
                          ? [...selected, name]
                          : selected.filter((n) => n !== name)
                      })
                    }
                  />
                  {name}
                </label>
              ))}
            </details>
          )
        })}
      </div>
    </details>
  )
}

export function ScheduleEditor(props: EditorProps): React.JSX.Element {
  const { form, editing, busy, zh, submit, cancel, change } = props
  const node = useRef<HTMLFormElement>(null)
  const invalidPrompt = form.prompt.length > 12000
  const errorId = useId()
  useLayoutEffect(() => {
    const parent = node.current?.closest('.work-panel')
    parent?.scrollTo?.({ top: 0 })
    const input = node.current?.querySelector('input')
    input?.focus()
    input?.select()
  }, [])
  return (
    <form
      className="sc-page sc-editor"
      ref={node}
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <header className="sc-head">
        <button
          type="button"
          className="sc-back"
          aria-label={zh ? '返回任务列表' : 'Back to tasks'}
          onClick={cancel}
        >
          <Glyph name="back" size={18} />
        </button>
        <h3>
          {zh
            ? editing
              ? '编辑定时任务'
              : '新建定时任务'
            : editing
              ? 'Edit scheduled task'
              : 'New scheduled task'}
        </h3>
        {props.invalidModel && (
          <span className="sched-tag bad">
            <Icon name="alert" size={13} />
            <span>{zh ? '模型不可用' : 'Model unavailable'}</span>
          </span>
        )}
      </header>
      <label className="sc-field">
        {zh ? '任务名称' : 'Name'}
        <input
          required
          maxLength={120}
          value={form.name}
          placeholder={zh ? '例如，工作日项目小结' : 'e.g. Weekday project summary'}
          onChange={(e) => change({ name: e.target.value })}
        />
      </label>
      <label className="sc-field">
        {zh ? '任务内容' : 'Prompt'}
        <textarea
          required
          maxLength={12000}
          rows={3}
          value={form.prompt}
          placeholder={zh ? '希望每次运行时完成什么？' : 'What should happen on each run?'}
          aria-invalid={invalidPrompt || undefined}
          aria-describedby={invalidPrompt ? errorId : undefined}
          onChange={(e) => change({ prompt: e.target.value })}
        />
      </label>
      {invalidPrompt && (
        <div className="sc-error" id={errorId} role="alert">
          {zh
            ? '任务内容超过 12000 字，请精简后保存。'
            : 'Shorten the prompt to 12,000 characters.'}
        </div>
      )}
      <Timing {...props} />
      <Extensions {...props} />
      <footer className="sc-footer">
        <label>
          <input
            type="checkbox"
            role="switch"
            className="switch"
            checked={form.enabled}
            onChange={(e) => change({ enabled: e.target.checked })}
          />
          {zh ? '启用定时执行' : 'Enable schedule'}
        </label>
        <div>
          <button className="btn" type="button" onClick={cancel}>
            {zh ? '取消' : 'Cancel'}
          </button>
          <button
            className="btn primary"
            type="submit"
            disabled={
              busy ||
              !upcoming(props.rule) ||
              !form.name.trim() ||
              !form.prompt.trim() ||
              invalidPrompt
            }
          >
            {zh ? '保存' : 'Save'}
          </button>
        </div>
      </footer>
    </form>
  )
}
