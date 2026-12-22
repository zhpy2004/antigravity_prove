import { useCallback, useEffect, useRef, useState } from 'react'
import type { ConfigOption, SessionView } from '../../../shared/types'
import type { DevSnapshot } from '../../../shared/dev-workspace'
import {
  WORK_MODEL_UNAVAILABLE,
  parseUnavailableModelError,
  type WorkAction,
  type WorkState
} from '../../../shared/work'
import type { Dock, Pane } from './dev-dock'
import type { useWorkspace } from './use-workspace'
import { ServerLog } from './DevPanels'
import { useI18n } from '../i18n'
import { SchedulesPanel } from './SchedulesPanel'
interface Props {
  dock: Dock
  view: SessionView
  catalogOptions?: ConfigOption[]
  kind: Pane
  dev: DevSnapshot
  act: ReturnType<typeof useWorkspace>['act']
  onDiff: (file?: string) => void
  onActivate: (id: string) => void
}
const empty: WorkState = { sessions: [], runs: [], findings: [], schedules: [] }
function elapsed(start: number, end = Date.now()): string {
  const s = Math.max(0, Math.floor((end - start) / 1000))
  return [Math.floor(s / 60), s % 60].map((n) => String(n).padStart(2, '0')).join(':')
}
export function WorkPanel(props: Props): React.JSX.Element {
  const { dock: d, view, kind, onActivate, onDiff } = props
  const { api, id } = d
  const zh = useI18n().lang === 'zh'
  const [state, set] = useState<WorkState>(empty)
  const [busy, mark] = useState(false)
  const [issue, fail] = useState('')
  const seq = useRef(0)
  const inflight = useRef(false)
  const run = useCallback(
    async (a: WorkAction): Promise<WorkState | undefined> => {
      const quiet = a.kind === 'list'
      if (inflight.current) return
      if (!quiet) {
        inflight.current = true
        mark(true)
        fail('')
      }
      const token = ++seq.current
      try {
        const result = await api.work(
          id,
          a.kind === 'list' && kind === 'parallel' ? { kind: 'list', swarm: true } : a
        )
        if (seq.current === token) set(result)
        return result
      } catch (e) {
        const unavailableModel = parseUnavailableModelError(e)
        if (unavailableModel) {
          if (seq.current === token)
            fail(
              zh
                ? `指定模型 ${unavailableModel} 已不可用（可能已下线或更名），未消耗配额。请重新选择可用模型后再运行。`
                : `Configured model ${unavailableModel} is unavailable (retired or renamed). Zero quota spent. Reselect a valid model before running.`
            )
          return undefined
        }
        const errors: Record<string, string[]> = {
          [WORK_MODEL_UNAVAILABLE]: [
            '指定模型已不可用，请重新选择可用模型后再运行。',
            'Configured model is unavailable. Reselect a valid model before running.'
          ],
          REVIEW_NO_DIFF: ['没有可审查的文本变更', 'No text changes to review'],
          REVIEW_RUNNING: ['审查进行中', 'Review in progress'],
          SCHEDULE_DATE: ['请选择未来的时间', 'Choose a future time'],
          SCHEDULE_CRON: ['请检查五段 Cron 表达式', 'Check the five-field cron expression'],
          SCHEDULE_BUSY: ['任务仍在运行', 'Task already running'],
          WORK_LIMIT: ['一次最多 6 项，同时最多运行 12 项', 'Up to 6 per batch and 12 running'],
          PR_READY: ['没有等待中的检查，无法启用自动合并', 'No pending checks for auto-merge'],
          PR_GH: ['请检查 GitHub CLI 登录与仓库权限', 'Check GitHub CLI access'],
          PR_BINDING: [
            'PR 与当前仓库或分支不匹配',
            'Pull request does not match repository or branch'
          ],
          WORK_MCP: ['所选 MCP 不可用', 'Selected MCP unavailable']
        }
        const code = Object.keys(errors).find((k) => String(e).includes(k))
        if (seq.current === token)
          fail(
            code
              ? errors[code][zh ? 0 : 1]
              : zh
                ? '操作未完成，请检查项目和会话状态。'
                : 'Action failed. Check project and session status.'
          )
        return undefined
      } finally {
        if (!quiet) {
          inflight.current = false
          mark(false)
        }
      }
    },
    [api, id, zh, kind]
  )
  useEffect(() => {
    if (kind === 'plan') return
    const sync = (): void => {
      void run({ kind: 'list' })
    }
    void run({ kind: kind === 'pr' ? 'pr' : 'list' })
    const off = api.onHost((e) => {
      if (e.type === 'work-change') sync()
    })
    const timer = setInterval(sync, kind === 'tasks' ? 1000 : 3000)
    return () => {
      clearInterval(timer)
      off()
    }
  }, [api, kind, run])
  const [prompt, write] = useState('')
  const [recipient, sendTo] = useState('')
  const [message, edit] = useState('')
  const others = state.sessions.filter((s) => s.id !== id)
  const target = others.find((s) => s.id === recipient) ?? others[0]
  const review = state.runs.find((r) => r.id === state.reviewId)
  const reviewing = review?.status === 'running' || review?.status === 'starting'
  const findings = state.findings.filter((f) => !f.dismissed)
  const pr = state.pr
  const alert = issue && (
    <div className="tools-error" role="alert">
      {issue}
    </div>
  )
  if (kind === 'tasks')
    return (
      <>
        {alert}
        <Tasks {...props} state={state} run={run} zh={zh} />
      </>
    )
  return (
    <div className="work-panel">
      {alert}
      {kind === 'plan' && (
        <>
          <h3>{zh ? '计划' : 'Plan'}</h3>
          {!view.plan.length && <p>{zh ? '此会话暂无计划' : 'No plan in this session'}</p>}
          {view.plan.map((step, i) => (
            <p key={i} className={step.status}>
              <span>
                {step.status === 'completed' ? '✓' : step.status === 'in_progress' ? '●' : '○'}
              </span>{' '}
              {step.content}
            </p>
          ))}
        </>
      )}
      {kind === 'parallel' && (
        <>
          {!state.swarm && <h3>{zh ? '并行协作' : 'Parallel work'}</h3>}
          {state.swarm && (
            <section className="swarm-overview" aria-label="Swarm">
              <h3>{state.swarm.title || 'Swarm'}</h3>
              <small>
                {state.swarm.members.length}
                {zh ? ' 位成员' : ' members'}
              </small>
              <p>{[state.swarm.phase, state.swarm.headline].filter(Boolean).join(' · ')}</p>
              {state.swarm.attention.map((a, i) => (
                <p key={i}>
                  <b>{a.title}</b> {a.why}
                </p>
              ))}
              {state.swarm.threads.map((a, i) => (
                <p key={i}>
                  <b>{a.title}</b> {a.goal} <small>{a.tasks?.join(' · ')}</small>
                </p>
              ))}
              {state.swarm.members.map((m, i) => (
                <p className="swarm-member" key={i}>
                  <span>{m.task || m.name}</span>
                  <small>{[m.task ? m.name : m.role, m.status].filter(Boolean).join(' · ')}</small>
                </p>
              ))}
              {!!state.swarm.screenshots?.length && (
                <Timeline key={id} dock={d} shots={state.swarm.screenshots} />
              )}
              {state.swarm.posts.length > 0 && (
                <details>
                  <summary>
                    {zh ? '最近消息' : 'Recent posts'} · {state.swarm.posts.length}
                  </summary>
                  {state.swarm.posts.map((m, i) => (
                    <p key={i}>
                      <b>{m.agent}</b> {m.text}
                    </p>
                  ))}
                </details>
              )}
            </section>
          )}
          {state.swarm && <hr />}
          <label>
            {zh ? '每行一项，共用当前项目目录' : 'One task per line in this project folder'}
            <textarea value={prompt} rows={4} onChange={(e) => write(e.target.value)} />
          </label>
          <button
            className="primary"
            disabled={!prompt.trim() || busy}
            onClick={async () => {
              if (
                await run({
                  kind: 'spawn',
                  prompts: prompt
                    .split('\n')
                    .map((p) => p.trim())
                    .filter(Boolean)
                })
              ) {
                write('')
                d.open({ kind: 'tasks', key: 'tasks' })
              }
            }}
          >
            {zh ? '并行启动' : 'Start in parallel'}
          </button>
          {target && (
            <section>
              <label>
                {zh ? '项目会话' : 'Project session'}
                <select value={target.id} onChange={(e) => sendTo(e.target.value)}>
                  {others.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title} · {s.id.slice(0, 6)}
                    </option>
                  ))}
                </select>
              </label>
              <textarea
                rows={3}
                aria-label={zh ? '消息' : 'Message'}
                value={message}
                onChange={(e) => edit(e.target.value)}
              />
              <button
                disabled={!message.trim() || busy}
                onClick={async () => {
                  if (await run({ kind: 'message', id: target.id, text: message })) edit('')
                }}
              >
                {zh ? '发送到会话' : 'Send to session'}
              </button>
              <button onClick={() => onActivate(target.id)}>
                {zh ? '查看会话' : 'View session'}
              </button>
            </section>
          )}
        </>
      )}
      {kind === 'schedule' && (
        <SchedulesPanel
          dock={d}
          view={view}
          catalogOptions={props.catalogOptions}
          state={state}
          run={run}
          busy={busy}
          zh={zh}
          onActivate={onActivate}
        />
      )}
      {kind === 'review' && (
        <>
          <h3>{zh ? '代码审查' : 'Code review'}</h3>
          <button
            className="primary"
            disabled={busy || reviewing}
            onClick={() => void run({ kind: 'review' })}
          >
            {reviewing
              ? zh
                ? '正在审查…'
                : 'Reviewing…'
              : state.reviewId
                ? zh
                  ? '重新审查'
                  : 'Review again'
                : zh
                  ? '审查变更'
                  : 'Review changes'}
          </button>
          {review && (
            <button onClick={() => onActivate(review.id)}>
              {zh ? '查看会话' : 'View session'}
            </button>
          )}
          {!!findings.length && (
            <button disabled={busy} onClick={() => void run({ kind: 'fix' })}>
              {zh ? '全部修复' : 'Fix all'}
            </button>
          )}
          {!state.reviewId && (
            <p>
              {zh
                ? '在独立的计划模式会话中审查当前 Git 变更。敏感文件和过大的片段会跳过。'
                : 'Review Git changes in a separate plan-mode session. Sensitive files and oversized hunks are skipped.'}
            </p>
          )}
          {state.reported && !findings.length && (
            <p>{zh ? '没有待处理的问题' : 'No outstanding findings'}</p>
          )}
          {review && !reviewing && !state.reported && (
            <p>{zh ? '审查未提交报告，请查看会话。' : 'No report received. Check the session.'}</p>
          )}
          {state.findings.map(
            (f, index) =>
              !f.dismissed && (
                <section key={index}>
                  <b>
                    {zh ? { high: '高', medium: '中', low: '低' }[f.severity] : f.severity} ·{' '}
                    {f.title}
                  </b>
                  <p>{f.detail}</p>
                  <button onClick={() => onDiff(f.file)}>
                    {f.file}:{f.line}
                  </button>
                  <button disabled={busy} onClick={() => void run({ kind: 'fix', index })}>
                    {zh ? '修复' : 'Fix'}
                  </button>
                  <button disabled={busy} onClick={() => void run({ kind: 'dismiss', index })}>
                    {zh ? '忽略' : 'Dismiss'}
                  </button>
                </section>
              )
          )}
        </>
      )}
      {kind === 'pr' && (
        <>
          <h3>
            PR & CI{' '}
            <button disabled={busy} onClick={() => void run({ kind: 'pr' })}>
              {zh ? '刷新' : 'Refresh'}
            </button>
          </h3>
          {!pr && !busy && !issue && (
            <p>
              {zh
                ? '未找到当前分支的 PR，请确认 GitHub CLI 已登录。'
                : 'No PR for this branch. Check GitHub CLI access.'}
            </p>
          )}
          {pr && (
            <>
              <button onClick={() => void api.openExternal(pr.url)}>
                {pr.repo} #{pr.number} ↗
              </button>
              <p>
                {pr.state} · {pr.title}
              </p>
              {pr.error && <p role="alert">{pr.error}</p>}
              {pr.checks.map((c, i) => (
                <p key={i}>
                  {c.state} ·{' '}
                  {c.url ? (
                    <button onClick={() => void api.openExternal(c.url!)}>{c.name} ↗</button>
                  ) : (
                    c.name
                  )}
                </p>
              ))}
              {pr.comments.map((c, i) => (
                <p key={i}>
                  <b>{c.author}</b> {c.body}
                </p>
              ))}
              <button
                disabled={
                  busy ||
                  pr.state !== 'OPEN' ||
                  (!pr.comments.length &&
                    !pr.checks.some((c) => /FAIL|ERROR|TIMED_OUT|ACTION_REQUIRED/.test(c.state)))
                }
                onClick={() =>
                  void run({ kind: 'prFix', repo: pr.repo, number: pr.number, enabled: true })
                }
              >
                {zh ? '请求本地修复' : 'Request local fixes'}
              </button>
              <section>
                {(['prAuto', 'prArchive', 'prMerge'] as const).map((action, i) => (
                  <label key={action}>
                    <input
                      type="checkbox"
                      checked={[pr.fix, pr.archive, pr.merge][i]}
                      disabled={busy || pr.state !== 'OPEN'}
                      onChange={(e) =>
                        void run({
                          kind: action,
                          repo: pr.repo,
                          number: pr.number,
                          enabled: e.target.checked
                        })
                      }
                    />
                    {
                      (zh
                        ? [
                            '失败检查或新评审触发本地修复',
                            '合并或关闭后归档会话',
                            'GitHub 自动合并'
                          ]
                        : [
                            'Local fixes on failure or new feedback',
                            'Archive session after merge or close',
                            'GitHub auto-merge'
                          ])[i]
                    }
                  </label>
                ))}
              </section>
            </>
          )}
        </>
      )}
    </div>
  )
}
export type Run = (a: WorkAction) => Promise<WorkState | undefined>
function Tasks({
  dock: d,
  dev,
  act,
  onActivate,
  state,
  run,
  zh
}: Props & { state: WorkState; run: Run; zh: boolean }): React.JSX.Element {
  const [more, show] = useState('')
  const items = [
    ...dev.terminals
      .filter((t) => t.profile)
      .map((t) => ({
        id: t.id,
        title: t.title,
        time: t.started ?? 0,
        end: t.ended,
        status:
          t.code === undefined
            ? 'running'
            : t.code === 0
              ? 'done'
              : t.code === -1
                ? 'stopped'
                : 'failed',
        server: t,
        log: ''
      })),
    ...state.runs
      .filter((r) => r.id !== d.id)
      .map((r) => ({ ...r, server: undefined, log: r.output }))
  ]
  const live = (s: string): boolean => s === 'running' || s === 'starting'
  items.sort((a, b) => Number(live(b.status)) - Number(live(a.status)) || b.time - a.time)
  return (
    <div className="taskboard">
      {!items.length && <p className="task-empty">{zh ? '暂无后台任务' : 'No background tasks'}</p>}
      {items.map((t) => {
        const active = live(t.status),
          server = t.server
        const title = active
          ? zh
            ? '运行中'
            : 'Running'
          : t.status === 'done'
            ? zh
              ? '已完成'
              : 'Completed'
            : t.status === 'failed'
              ? zh
                ? '失败'
                : 'Failed'
              : zh
                ? '已停止'
                : 'Stopped'
        return (
          <details
            name="background-tasks"
            key={t.id}
            className={active ? 'task-active' : 'task-ended'}
            onToggle={(e) => {
              if (!e.currentTarget.open && more === t.id) show('')
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && more) {
                e.preventDefault()
                e.stopPropagation()
                show('')
                e.currentTarget.querySelector('button')?.focus()
              }
            }}
          >
            <summary>
              <span
                role="img"
                aria-label={title}
                title={title}
                className={'task-state ' + (active ? 'task-running' : t.status)}
              >
                {active ? '' : t.status === 'done' ? '✓' : t.status === 'failed' ? '!' : '–'}
              </span>
              <span className="task-name" title={t.title}>
                {t.title}
              </span>
              <time>{elapsed(t.time, t.end)}</time>
            </summary>
            <div className="task-body">
              {server ? (
                <ServerLog api={d.api} id={d.id} server={server} />
              ) : (
                <pre>{t.log || title}</pre>
              )}
              <button
                className="task-more"
                aria-label={t.title + (zh ? '的操作' : ' actions')}
                aria-expanded={more === t.id}
                onClick={() => show(more === t.id ? '' : t.id)}
              >
                ···
              </button>
              {more === t.id && (
                <div
                  className="task-actions"
                  onBlur={(e) => {
                    if (
                      e.relatedTarget &&
                      !e.currentTarget.parentElement?.contains(e.relatedTarget)
                    )
                      show('')
                  }}
                >
                  {!server && (
                    <button onClick={() => onActivate(t.id)}>
                      {zh ? '查看会话' : 'View session'}
                    </button>
                  )}
                  {server?.url && active && (
                    <button
                      onClick={() => {
                        d.show('browser')
                        void act({ kind: 'navigate', url: server.url! })
                      }}
                    >
                      {zh ? '打开预览' : 'Open preview'}
                    </button>
                  )}
                  <button
                    onClick={() => {
                      show('')
                      if (server) void act({ kind: active ? 'stop' : 'restart', id: t.id })
                      else void run({ kind: active ? 'stop' : 'retry', id: t.id })
                    }}
                  >
                    {active ? (zh ? '停止' : 'Stop') : zh ? '重试' : 'Retry'}
                  </button>
                  {server && !active && (
                    <button onClick={() => void act({ kind: 'close', id: t.id })}>
                      {zh ? '移除' : 'Remove'}
                    </button>
                  )}
                </div>
              )}
            </div>
          </details>
        )
      })}
    </div>
  )
}

function Timeline({
  dock,
  shots
}: {
  dock: Dock
  shots: { key: string; agent: string; caption: string }[]
}): React.JSX.Element {
  const { api, id } = dock
  const zh = useI18n().lang === 'zh'
  const [picked, pick] = useState('')
  const [image, set] = useState<{ key: string; url?: string }>()
  const selected = shots.find((s) => s.key === picked) ?? shots.at(-1)!
  const key = selected.key
  const zoom = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    let live = true
    void api.work(id, { kind: 'list', swarm: true, screenshot: key }).then(
      (r) => {
        if (live) set({ key, url: r.swarm?.image })
      },
      () => {
        if (live) set({ key })
      }
    )
    return () => {
      live = false
    }
  }, [id, api, key])
  const title = selected.caption || selected.agent
  return (
    <div className="swarm-shots">
      <header>
        <strong>{zh ? '截图时间线' : 'Screenshot timeline'}</strong>
        <small>{shots.length}</small>
      </header>
      {image?.key !== key ? (
        <p role="status">{zh ? '正在读取截图…' : 'Loading…'}</p>
      ) : image.url ? (
        <>
          <figure>
            <button
              type="button"
              aria-label={zh ? '放大截图' : 'Enlarge screenshot'}
              onClick={() => zoom.current?.showModal()}
            >
              <img src={image.url} alt={title} />
            </button>
            <figcaption>
              {[selected.agent, selected.caption].filter(Boolean).join(' · ')}
            </figcaption>
          </figure>
          <dialog ref={zoom} aria-label={title} onClick={() => zoom.current?.close()}>
            <button type="button" aria-label={zh ? '关闭' : 'Close'}>
              <img src={image.url} alt={title} />
            </button>
          </dialog>
        </>
      ) : (
        <p role="alert">{zh ? '截图不可用' : 'Image unavailable'}</p>
      )}
      {[...shots].reverse().map((shot, i) => (
        <button
          className="swarm-shot"
          key={shot.key}
          aria-pressed={shot.key === key}
          onClick={() => pick(shot.key)}
        >
          <FrameThumbnail dock={dock} frameKey={shot.key} index={shots.length - i} />
          <span>{shot.caption || shot.agent}</span>
          <small>{shot.agent}</small>
        </button>
      ))}
    </div>
  )
}

// Decode only visible thumbnails, then discard the full-size bytes.
function FrameThumbnail({
  dock,
  frameKey,
  index
}: {
  dock: Dock
  frameKey: string
  index: number
}): React.JSX.Element {
  const node = useRef<HTMLCanvasElement>(null)
  const [ready, mark] = useState(false)
  const { api, id } = dock
  useEffect(() => {
    const canvas = node.current
    if (!canvas || typeof IntersectionObserver === 'undefined') return
    let live = true
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return
      observer.disconnect()
      void api
        .work(id, { kind: 'list', swarm: true, screenshot: frameKey })
        .then(async (r) => {
          if (!live || !r.swarm?.image) return
          const img = new Image()
          img.src = r.swarm.image
          await img.decode()
          if (!live) return
          const ctx = canvas.getContext('2d')
          if (!ctx) return
          const scale = Math.min(canvas.width / img.naturalWidth, canvas.height / img.naturalHeight)
          const w = img.naturalWidth * scale,
            h = img.naturalHeight * scale
          ctx.drawImage(img, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h)
          mark(true)
        })
        .catch(() => {})
    })
    observer.observe(canvas)
    return () => {
      live = false
      observer.disconnect()
    }
  }, [api, id, frameKey])
  return (
    <span className="frame-thumb" aria-hidden="true">
      <canvas ref={node} width={156} height={94} />
      {!ready && <small>{String(index).padStart(2, '0')}</small>}
    </span>
  )
}
