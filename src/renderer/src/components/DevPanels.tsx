import { useWorkspace } from './use-workspace'
import { CaptureEditor } from './CaptureEditor'
import { useEffect, useRef, useState, useCallback, useLayoutEffect } from 'react'
import type { Terminal } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import type { AgyApi } from '../../../shared/ipc-contract'
import type { TerminalInfo } from '../../../shared/dev-workspace'
import { reference, type Dock } from './dev-dock'
import { useI18n } from '../i18n'
import './dev-panels.css'

export function DevButtons({
  dock: d,
  runningCount = 0,
  completedCount = 0,
  onOpenActivity
}: {
  dock: Dock
  runningCount?: number
  completedCount?: number
  onOpenActivity?: () => void
}): React.JSX.Element {
  const { t, lang } = useI18n()
  const zh = lang === 'zh'
  const label = zh ? '工具' : 'Tools'
  const badge = runningCount > 0 ? runningCount : completedCount > 0 ? completedCount : 0
  const badgeTitle =
    runningCount > 0
      ? t('activityToolsBadgeRunning', { count: runningCount })
      : completedCount > 0
        ? t('activityToolsBadgeCompleted', { count: completedCount })
        : undefined
  return (
    <div className="dev-buttons">
      <button
        type="button"
        aria-label={label}
        aria-pressed={!!d.active}
        title={badgeTitle ? `${label} · ${badgeTitle}  Ctrl + \u0060` : label + '  Ctrl + \u0060'}
        onClick={() => {
          if (d.active) d.toggle()
          else if (badge > 0 && onOpenActivity) onOpenActivity()
          else d.toggle()
        }}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          aria-hidden="true"
        >
          <rect x="2" y="3" width="16" height="14" rx="3" />
          <path d="M11 3v14" />
        </svg>
        <span>{label}</span>
        {badge > 0 && (
          <span className="tb-badge" title={badgeTitle}>
            {badge}
          </span>
        )}
      </button>
    </div>
  )
}
type Act = ReturnType<typeof useWorkspace>['act']
export function TerminalSurface({
  dock: d,
  item,
  act
}: {
  dock: Dock
  item: TerminalInfo
  act: Act
}): React.JSX.Element {
  const { api, id } = d
  const zh = useI18n().lang === 'zh'
  const node = useRef<HTMLDivElement>(null),
    terminal = useRef<Terminal | null>(null)
  const [menu, show] = useState(false)
  useEffect(() => {
    const open = (): void => show(true)
    window.addEventListener('agy:terminal-actions', open)
    return () => window.removeEventListener('agy:terminal-actions', open)
  }, [])
  const [selected, select] = useState(false)
  const [message, notice] = useState('')
  const tid = item.id
  useEffect(() => {
    let closed = false,
      dispose = (): void => {}
    void Promise.all([import('@xterm/xterm'), import('@xterm/addon-fit')])
      .then(async ([{ Terminal }, { FitAddon }]) => {
        if (closed || !node.current) return
        const t = new Terminal({
          fontFamily: 'Cascadia Mono, Consolas, monospace',
          fontSize: 13,
          lineHeight: 1.2,
          cursorBlink: true,
          scrollback: 4000,
          theme: {
            background: '#100f1b',
            foreground: '#e9e6fa',
            cursor: '#bdaaff',
            selectionBackground: '#594996'
          }
        })
        const fit = new FitAddon()
        t.loadAddon(fit)
        t.open(node.current)
        terminal.current = t
        const resize = (): void => {
          if (node.current?.clientWidth && node.current?.clientHeight) fit.fit()
        }
        const obs = new ResizeObserver(resize)
        obs.observe(node.current)
        let seq = -1
        let pending: { seq: number; data: string }[] = []
        const off = api.onHost((e) => {
          if (e.type !== 'dev' || e.sessionId !== id || e.event !== 'data' || e.id !== tid) return
          if (seq < 0) pending.push(e)
          else if (e.seq > seq) {
            t.write(e.data)
            seq = e.seq
          }
        })
        t.onResize(({ cols, rows }) => {
          void act({ kind: 'resize', id: tid, cols, rows })
        })
        t.onSelectionChange(() => select(t.hasSelection()))
        t.attachCustomKeyEventHandler(
          (e) =>
            !(
              e.ctrlKey &&
              (e.code === 'Backquote' || (e.shiftKey && ['KeyB', 'KeyS'].includes(e.code)))
            )
        )
        dispose = () => {
          off()
          obs.disconnect()
          terminal.current = null
          t.dispose()
        }
        resize()
        const snapshot = await api.dev(id, { kind: 'list' }).catch(() => undefined)
        if (closed) return
        const tab = snapshot?.terminals.find((x) => x.id === tid)
        if (!tab) return
        seq = tab.seq
        // Never replay terminal responses to scrollback into the live shell.
        t.write(tab.output, () => {
          if (closed) return
          if (tab.code === undefined) t.onData((data) => void act({ kind: 'input', id: tid, data }))
        })
        for (const e of pending)
          if (e.seq > seq) {
            seq = e.seq
            t.write(e.data)
          }
        pending = []
        if (!document.activeElement?.matches('.tools-tab [role="tab"]:focus-visible')) t.focus()
      })
      .catch(() => notice(zh ? '终端初始化失败' : 'Terminal initialization failed'))
    return () => {
      closed = true
      dispose()
    }
  }, [api, id, tid, act, zh, item.code])
  const command = async (action: string): Promise<void> => {
    show(false)
    const t = terminal.current
    if (!t) return
    try {
      if (action === 'paste') t.paste(await navigator.clipboard.readText())
      if (action === 'copy') await navigator.clipboard.writeText(t.getSelection())
      if (action === 'quote')
        reference(id, '[Terminal · ' + item.title + ']\n' + t.getSelection().slice(0, 12000))
      if (action === 'clear') {
        t.write('\x1b[2J\x1b[H')
        t.clear()
        await act({ kind: 'clear', id: tid })
      }
    } catch {
      notice(zh ? '剪贴板不可用' : 'Clipboard unavailable')
    }
    t.focus()
  }
  const tools = (
    <>
      <button disabled={!selected} onClick={() => void command('copy')}>
        {zh ? '复制' : 'Copy'}
      </button>
      <button disabled={item.code !== undefined} onClick={() => void command('paste')}>
        {zh ? '粘贴' : 'Paste'}
      </button>
      <button disabled={!selected} onClick={() => void command('quote')}>
        {zh ? '引用选区' : 'Attach selection'}
      </button>
      <button onClick={() => void command('clear')}>{zh ? '清屏' : 'Clear'}</button>
      <button
        onClick={() => {
          show(false)
          void act({ kind: 'restart', id: tid }).then((r) => {
            if (r && !r.cancelled) terminal.current?.reset()
          })
        }}
      >
        {zh ? '重启' : 'Restart'}
      </button>
    </>
  )
  return (
    <>
      <div
        className="dev-xterm"
        ref={node}
        onContextMenu={(e) => {
          e.preventDefault()
          show(true)
        }}
        onMouseDown={() => show(false)}
      />
      {menu && (
        <div
          className="dev-popup"
          role="group"
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              show(false)
              terminal.current?.focus()
            }
          }}
        >
          {tools}
        </div>
      )}
      {(message || item.url || item.code !== undefined) && (
        <div className="dev-line dev-foot">
          {item.code !== undefined && (
            <span>
              {zh ? '已退出' : 'Exit'} {item.code}
            </span>
          )}
          {message}
          {item.url && (
            <button
              onClick={() => {
                d.show('browser')
                void act({ kind: 'navigate', url: item.url! })
              }}
            >
              {zh ? '打开预览' : 'Preview'}
            </button>
          )}
          <span className="dev-fill" />
          <button
            onClick={() =>
              void act({ kind: 'restart', id: tid }).then((r) => {
                if (r && !r.cancelled) terminal.current?.reset()
              })
            }
          >
            {zh ? '重启' : 'Restart'}
          </button>
        </div>
      )}
    </>
  )
}

export function ServerLog({
  api,
  id,
  server
}: {
  api: AgyApi
  id: string
  server: TerminalInfo
}): React.JSX.Element {
  const [chunk, set] = useState({ id: server.id, seq: server.seq, tail: server.output })
  if (chunk.id !== server.id || server.seq > chunk.seq)
    set({ id: server.id, seq: server.seq, tail: server.output })
  const tail = chunk.tail
  const ref = useRef<HTMLPreElement>(null)
  useEffect(() => {
    let seq = server.seq
    return api.onHost((e) => {
      if (
        e.type === 'dev' &&
        e.event === 'data' &&
        e.id === server.id &&
        e.sessionId === id &&
        e.seq > seq
      ) {
        seq = e.seq
        set((old) =>
          old.id !== e.id || old.seq >= e.seq
            ? old
            : { id: e.id, seq: e.seq, tail: (old.tail + e.data).slice(-32000) }
        )
      }
    })
  }, [api, id, server])
  useLayoutEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight
  }, [tail])
  return (
    <pre ref={ref} className="dev-log">
      {/* ANSI sequences and OSC title strings in ConPTY logs. */}
      {/* eslint-disable-next-line no-control-regex */}
      {tail.slice(-32000).replace(/\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007]*\u0007)/g, '')}
    </pre>
  )
}
function PageSurface({ api, id }: { api: AgyApi; id: string }): React.JSX.Element {
  const node = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = node.current!
    let last = ''
    const update = (): void => {
      const { x, y, width, height } = el.getBoundingClientRect()
      const rect = { x, y, width, height }
      const hidden =
        document.hidden ||
        document.querySelector(
          'dialog[open],[aria-modal="true"],[role="dialog"],[role="menu"],.drop-veil'
        ) ||
        !width ||
        !height
      const key = hidden ? 'hide' : JSON.stringify(rect)
      if (last === key) return
      last = key
      void api.dev(id, hidden ? { kind: 'hide' } : { kind: 'bounds', rect }).catch(() => {})
    }
    const resize = new ResizeObserver(update)
    const mutation = new MutationObserver(update)
    resize.observe(el)
    mutation.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['open', 'aria-modal', 'role']
    })
    document.addEventListener('visibilitychange', update)
    window.addEventListener('resize', update)
    update()
    return () => {
      resize.disconnect()
      mutation.disconnect()
      document.removeEventListener('visibilitychange', update)
      window.removeEventListener('resize', update)
      void api.dev(id, { kind: 'hide' }).catch(() => {})
    }
  }, [api, id])
  return <div ref={node} className="dev-page" />
}
export function BrowserPanel({ dock: d }: { dock: Dock }): React.JSX.Element {
  const { api, id } = d
  const { state, act, error, zh } = useWorkspace(d, true)
  const page = state.page
  const [settings, configure] = useState(false)
  const [draft, address] = useState<string | null>(null)
  const [choice, choose] = useState<string>()
  const [command, edit] = useState('')
  const [port, changePort] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, notify] = useState('')
  const [logs, setLogs] = useState<'page' | 'server'>()
  const services = state.terminals.filter((t) => t.profile)
  const profiles = state.profiles ?? []
  const source = choice ?? (d.layout.server ? 's' + d.layout.server : undefined)
  const server =
    services.find((t) => 's' + t.id === source) ?? (!choice ? services.at(-1) : undefined)
  const profile =
    profiles.find((t) => 'p' + t.name === choice) ?? (choice !== 'custom' ? profiles[0] : undefined)
  const current = server ? 's' + server.id : profile ? 'p' + profile.name : 'custom'
  const live = server && server.code === undefined
  const start = async (): Promise<void> => {
    setBusy(true)
    const result = await act(
      profile
        ? { kind: 'start', name: profile.name }
        : { kind: 'custom', command, port: port ? Number(port) : undefined }
    )
    setBusy(false)
    if (result?.selected) {
      choose(undefined)
      d.patch({ server: result.selected })
      setLogs(undefined)
    }
  }
  const [image, capture] = useState('')
  const screenshot = useCallback(async () => {
    if (image) return
    notify('')
    const result = await act({ kind: 'capture' })
    if (result?.screenshot) capture(result.screenshot)
  }, [act, image])
  useEffect(() => {
    const handler = (): void => {
      void screenshot()
    }
    window.addEventListener('agy:dev-capture', handler)
    return () => window.removeEventListener('agy:dev-capture', handler)
  }, [screenshot])
  const go = (url: string): void => {
    if (url.trim()) {
      address(null)
      notify('')
      void act({ kind: 'navigate', url })
    }
  }
  if (image)
    return (
      <CaptureEditor
        image={image}
        dock={d}
        close={(saved) => {
          capture('')
          if (saved) notify(zh ? '截图已加入草稿' : 'Screenshot added to draft')
        }}
      />
    )
  const errors = page?.logs.filter((line) => line.startsWith('error')).length ?? 0
  const discovered = state.terminals.filter((t) => t.shell && t.url && t.code === undefined)
  return (
    <section aria-label={zh ? '内置浏览器' : 'Built-in browser'} className="dev-pane dev-browser">
      {(!page?.url || settings) && (
        <>
          <div className="dev-line">
            <select
              className="dev-fill"
              aria-label={zh ? '启动配置' : 'Launch profile'}
              value={current}
              onChange={(e) => {
                choose(e.target.value)
                notify('')
              }}
            >
              {services.map((t) => (
                <option key={t.id} value={'s' + t.id}>
                  {t.code === undefined ? '● ' : '○ '}
                  {t.title}
                </option>
              ))}
              {profiles.map((t) => (
                <option key={t.name} value={'p' + t.name}>
                  {t.name} · {[t.executable, ...t.args].join(' ')}
                </option>
              ))}
              <option value="custom">{zh ? '自定义命令' : 'Custom command'}</option>
            </select>
            <button
              aria-label={zh ? '刷新配置' : 'Reload profiles'}
              title="launch.json"
              onClick={() => void act({ kind: 'profiles' })}
            >
              ⟳
            </button>
            {server ? (
              <>
                {server.url && live && (
                  <button onClick={() => go(server.url!)}>{zh ? '打开' : 'Open'}</button>
                )}
                <button onClick={() => void act({ kind: 'restart', id: server.id })}>
                  {zh ? '重启' : 'Restart'}
                </button>
                <button onClick={() => void act({ kind: live ? 'stop' : 'close', id: server.id })}>
                  {live ? (zh ? '停止' : 'Stop') : zh ? '移除' : 'Remove'}
                </button>
              </>
            ) : (
              <button
                className="dev-primary"
                disabled={busy || (!profile && !command.trim())}
                onClick={() => void start()}
              >
                {zh ? '启动' : 'Start'}
              </button>
            )}
          </div>
          {current === 'custom' && (
            <form
              className="dev-line"
              onSubmit={(e) => {
                e.preventDefault()
                if (!busy && command.trim()) void start()
              }}
            >
              <input
                aria-label={zh ? '启动命令' : 'Start command'}
                className="dev-fill"
                value={command}
                placeholder="npm run dev"
                onChange={(e) => edit(e.target.value)}
              />
              <input
                className="dev-port"
                type="number"
                min={1}
                max={65535}
                aria-label={zh ? '端口（可选）' : 'Optional port'}
                value={port}
                placeholder={zh ? '端口' : 'Port'}
                onChange={(e) => changePort(e.target.value)}
              />
              <button hidden type="submit" />
            </form>
          )}
          {state.configError && (
            <div role="alert">
              {zh ? '无法读取 launch.json，请检查配置。' : 'Check launch.json configuration.'}
            </div>
          )}
        </>
      )}
      <form
        className="dev-line"
        onSubmit={(e) => {
          e.preventDefault()
          go(draft ?? page?.url ?? '')
        }}
      >
        {(['back', 'forward', 'refresh'] as const).map((k, i) => (
          <button
            key={k}
            type="button"
            aria-label={zh ? ['后退', '前进', '刷新'][i] : k}
            disabled={k === 'refresh' ? !page?.url : !page?.[k]}
            onClick={() => {
              address(null)
              void act({ kind: k })
            }}
          >
            {['←', '→', '↻'][i]}
          </button>
        ))}
        <input
          className="dev-fill"
          aria-label={zh ? '预览地址' : 'Preview address'}
          value={draft ?? page?.url ?? ''}
          onFocus={(e) => e.target.select()}
          onChange={(e) => address(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') address(null)
          }}
          placeholder="http://localhost:5173"
        />
        <button type="submit" aria-label={zh ? '访问地址' : 'Go'}>
          ↵
        </button>
        <button
          type="button"
          disabled={!page?.url}
          aria-pressed={!!page?.picking}
          onClick={() => void act({ kind: 'pick' })}
        >
          {zh ? '选元素' : 'Inspect'}
        </button>
        <button
          type="button"
          disabled={!page?.url}
          title="Ctrl + Shift + S"
          onClick={() => void screenshot()}
        >
          {zh ? '截图' : 'Capture'}
        </button>
        {page?.url && (
          <button
            type="button"
            aria-label={zh ? '启动配置与验证' : 'Server and verification'}
            aria-pressed={settings}
            onClick={() => {
              configure(!settings)
              setLogs(undefined)
            }}
          >
            ···
          </button>
        )}
      </form>
      {error && <div role="alert">{error}</div>}
      {page?.picking && (
        <div role="status">
          {zh ? '点击元素加入草稿，Esc 取消' : 'Click an element to quote it. Esc cancels.'}
        </div>
      )}
      {notice && (
        <button className="dev-note" onClick={() => notify('')}>
          {notice} ×
        </button>
      )}
      {page?.url ? (
        <PageSurface api={api} id={id} />
      ) : (
        <div className="dev-empty">
          <strong>{zh ? '预览本地应用' : 'Preview a local app'}</strong>
          <span>
            {zh
              ? '启动项目、输入地址，或从终端打开本地服务。'
              : 'Start a project or enter an address.'}
          </span>
          {discovered.map((t) => (
            <button key={t.id} onClick={() => go(t.url!)}>
              {t.url}
            </button>
          ))}
          <small>
            {zh ? '访问外部 HTTPS 站点需单独确认。' : 'External HTTPS sites require confirmation.'}
          </small>
        </div>
      )}
      {(settings || !page?.url || !!logs || errors > 0) && (
        <>
          {page?.report && (
            <div className="dev-report" role="status">
              {page.report}
            </div>
          )}
          <div className="dev-line dev-foot">
            <button
              aria-pressed={logs === 'page'}
              onClick={() => setLogs(logs === 'page' ? undefined : 'page')}
            >
              {zh ? '控制台' : 'Console'}
              {errors > 0 && <span className="dev-errors"> {errors}</span>}
            </button>
            <button
              disabled={!server}
              aria-pressed={logs === 'server'}
              onClick={() => setLogs(logs === 'server' ? undefined : 'server')}
            >
              {zh ? '服务日志' : 'Server logs'}
              {server?.code !== undefined ? ' · ' + server.code : ''}
            </button>
            <span className="dev-fill" />
            <label>
              <input
                type="checkbox"
                checked={!!page?.autoVerify}
                onChange={(e) => void act({ kind: 'autoVerify', enabled: e.target.checked })}
              />
              {zh ? '自动验证' : 'Auto verify'}
            </label>
            <button disabled={!page?.url} onClick={() => void act({ kind: 'verify' })}>
              {zh ? '验证' : 'Verify'}
            </button>
          </div>
          {logs === 'page' && (
            <pre className="dev-log">
              {page?.logs.join('\n') || (zh ? '暂无消息' : 'No messages')}
            </pre>
          )}
          {logs === 'server' && server && <ServerLog api={api} id={id} server={server} />}
        </>
      )}
    </section>
  )
}
