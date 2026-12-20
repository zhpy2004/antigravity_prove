import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { ConfigOption, SessionView } from '../../../shared/types'
import type { ShellName } from '../../../shared/dev-workspace'
import { FilePreviewContext } from '../file-links'
import { useWorkspace } from './use-workspace'
import { BrowserPanel, TerminalSurface } from './DevPanels'
import type { Dock, Pane, ToolTab } from './dev-dock'
import { closeDraft } from './editor-drafts'
import { WorkPanel } from './WorkPanel'
import { ActivityPanel } from './ActivityPanel'
import { McpPanel } from './SkillWidget'
import { Icon, type IconName } from './Icon'
import './workspace-tools.css'
const labels: Record<Pane, [string, string]> = {
  mcpApp: ['应用', 'App'],
  terminal: ['终端', 'Terminal'],
  browser: ['应用预览', 'Preview'],
  file: ['打开文件', 'Open file'],
  diff: ['差异', 'Changes'],
  plan: ['计划', 'Plan'],
  tasks: ['后台任务', 'Background tasks'],
  parallel: ['并行协作', 'Parallel work'],
  schedule: ['定时任务', 'Scheduled tasks'],
  review: ['代码审查', 'Code review'],
  pr: ['PR 与 CI', 'PR & CI'],
  activity: ['活动', 'Activity']
}
const tabIcons: Record<Pane, IconName> = {
  terminal: 'terminal',
  browser: 'globe',
  file: 'file',
  diff: 'branch',
  plan: 'book',
  tasks: 'activity',
  parallel: 'grid',
  schedule: 'refresh',
  review: 'search',
  pr: 'branch',
  mcpApp: 'puzzle',
  activity: 'activity'
}
export function WorkspaceTools({
  dock: d,
  view,
  catalogOptions,
  onDiff,
  onActivate,
  onCloseActivity,
  children
}: {
  dock: Dock
  view: SessionView
  catalogOptions?: ConfigOption[]
  onDiff: (path?: string) => void
  onActivate: (id: string) => void
  onCloseActivity?: () => void
  children: ReactNode
}): React.JSX.Element {
  const { state, act, error, zh } = useWorkspace(d)
  const { layout: l, patch, active } = d
  const selected = active?.key
  const [menuState, setMenuState] = useState<{ kind: 'add' | 'more'; key?: string }>()
  const menu = menuState && menuState.key === selected ? menuState.kind : undefined
  const setMenu = (kind: 'add' | 'more' | undefined): void =>
    setMenuState(kind ? { kind, key: selected } : undefined)
  const header = useRef<HTMLDivElement>(null)
  const openFile = useContext(FilePreviewContext)
  const label = (kind: Pane): string => labels[kind][zh ? 0 : 1]
  const tabName = (t: ToolTab): string =>
    (t.title ??
      (t.kind === 'terminal'
        ? state.terminals.find((x) => x.id === t.resource)?.title
        : t.kind === 'browser'
          ? state.pages?.find((x) => x.id === t.resource)?.title
          : undefined)) ||
    label(t.kind)
  const pending = useRef(false)
  const item = state.terminals.find((x) => x.id === active?.resource)
  const pageId = state.selectedPage
  useEffect(() => {
    if (!active || !state.shells) return
    const bind = (id: string): void =>
      patch((old) => ({
        tabs: old.tabs.map((t) => (t.key === active.key ? { ...t, resource: id } : t))
      }))
    if (active.kind === 'terminal' && !active.resource && !pending.current) {
      const existing = state.terminals.find(
        (t) => t.shell && !l.tabs.some((tab) => tab.resource === t.id)
      )
      if (existing) {
        bind(existing.id)
        return
      }
      pending.current = true
      void act({ kind: 'open', shell: state.shells[0] ?? 'PowerShell' })
        .then((r) => {
          if (r?.selected) bind(r.selected)
        })
        .finally(() => {
          pending.current = false
        })
    }
    if (active.kind === 'browser' && pageId) {
      if (!active.resource) bind(pageId)
      else if (pageId !== active.resource && state.pages?.some((p) => p.id === active.resource))
        void act({ kind: 'selectPage', id: active.resource })
    }
  }, [active, act, patch, state.shells, state.terminals, state.pages, pageId, l.tabs])
  useLayoutEffect(() => {
    const current = header.current?.querySelector<HTMLElement>('.tools-tab.current')
    if (!current) return
    const reveal = (): void => current.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    reveal()
    if (typeof ResizeObserver === 'undefined') return
    const resize = new ResizeObserver(reveal)
    resize.observe(current)
    resize.observe(current.parentElement!)
    return () => resize.disconnect()
  }, [selected])
  useEffect(() => {
    if (!menu) return
    const outside = (e: PointerEvent): void => {
      if (!header.current?.contains(e.target as Node)) setMenuState(undefined)
    }
    document.addEventListener('pointerdown', outside)
    header.current?.querySelector<HTMLElement>('[role=menuitem]')?.focus()
    return () => document.removeEventListener('pointerdown', outside)
  }, [menu])
  const add = async (kind: Pane, shell?: ShellName): Promise<void> => {
    setMenu(undefined)
    if (kind === 'file') {
      const paths = await d.api.pickFiles()
      for (const path of paths) openFile({ path }, header.current ?? document.body)
    } else if (kind === 'diff') onDiff()
    else if (kind === 'terminal' || kind === 'browser') {
      const r =
        kind === 'terminal'
          ? await act({ kind: 'open', shell: shell ?? 'PowerShell' })
          : l.tabs.some((t) => t.kind === 'browser')
            ? await act({ kind: 'newPage' })
            : await act({ kind: 'list' })
      const id = kind === 'browser' ? r?.selectedPage : r?.selected
      if (id) d.open({ kind, key: id, resource: id })
    } else d.open({ kind, key: kind })
  }
  const close = async (t: ToolTab): Promise<void> => {
    setMenu(undefined)
    if (t.target && !closeDraft(d.id, t.target.path, zh)) return
    if (t.resource && (t.kind === 'terminal' || t.kind === 'browser')) {
      const result = await act({
        kind: t.kind === 'browser' ? 'removePage' : 'close',
        id: t.resource
      })
      if (!result || result.cancelled) return
    }
    d.close(t.key)
    if (t.key === selected)
      requestAnimationFrame(() =>
        header.current?.querySelector<HTMLElement>('[aria-selected=true]')?.focus()
      )
  }
  const width = l.width ?? Math.round(window.innerWidth * 0.44)
  const resize = (value: number): void =>
    patch({ width: Math.max(340, Math.min(window.innerWidth - 260, value)) })
  const addMenuKinds = [
    'browser',
    'file',
    'diff',
    'plan',
    'activity',
    'tasks',
    'parallel',
    'schedule',
    'review',
    'pr'
  ] as const
  if (active?.kind === 'activity') {
    const wide = !!l.activityWide
    const otherTabs = l.tabs.filter((t) => t.kind !== 'activity')
    return (
      <aside
        aria-label={zh ? '活动' : 'Activity'}
        className={'workspace-tools activity-dock' + (wide ? ' activity-dock-wide' : '')}
        style={{ width: wide ? '480px' : '360px' }}
      >
        <ActivityPanel
          sessionId={d.id}
          api={d.api}
          selectedItemId={active.resource}
          wide={wide}
          onBack={() => d.open({ kind: 'activity', key: 'activity', resource: undefined })}
          onSelect={(itemId) => d.open({ kind: 'activity', key: 'activity', resource: itemId })}
          onToggleWide={() => patch({ activityWide: !wide })}
          onClose={() => (onCloseActivity ? onCloseActivity() : d.close('activity'))}
          headerMenu={
            <div
              className="activity-tools-menu-wrap"
              ref={header}
              onKeyDown={(e) => {
                if (menu && e.key === 'Escape') {
                  e.stopPropagation()
                  e.preventDefault()
                  setMenu(undefined)
                  header.current?.querySelector<HTMLElement>('[aria-expanded=true]')?.focus()
                }
                if (menu && ['ArrowDown', 'ArrowUp'].includes(e.key)) {
                  e.preventDefault()
                  const rows = Array.from(
                    header.current!.querySelectorAll<HTMLElement>('[role=menuitem]')
                  )
                  rows[
                    (rows.indexOf(document.activeElement as HTMLElement) +
                      (e.key === 'ArrowDown' ? 1 : -1) +
                      rows.length) %
                      rows.length
                  ]?.focus()
                }
              }}
            >
              <button
                type="button"
                className="activity-dock-icon-btn"
                aria-label={zh ? '更多工具' : 'More tools'}
                title={zh ? '更多工具' : 'More tools'}
                aria-haspopup="menu"
                aria-expanded={menu === 'add'}
                onClick={() => setMenu(menu === 'add' ? undefined : 'add')}
              >
                <Icon name="more" size={14} />
              </button>
              {menu === 'add' && (
                <div
                  role="menu"
                  className="tools-menu activity-tools-menu"
                  onBlur={(e) => {
                    if (e.relatedTarget && !header.current?.contains(e.relatedTarget))
                      setMenu(undefined)
                  }}
                >
                  {otherTabs.map((tab) => (
                    <button
                      role="menuitem"
                      key={tab.key}
                      onClick={() => {
                        setMenu(undefined)
                        d.open(tab)
                      }}
                    >
                      {tabName(tab)}
                    </button>
                  ))}
                  {d.apps
                    ?.filter((e) => e.surface === 'aux_pane')
                    .map((entry) => (
                      <button
                        role="menuitem"
                        key={entry.id}
                        title={entry.server}
                        onClick={() => {
                          setMenu(undefined)
                          d.openApp?.(entry)
                        }}
                      >
                        {entry.title}
                      </button>
                    ))}
                  {(state.shells ?? ['PowerShell']).map((shell) => (
                    <button role="menuitem" key={shell} onClick={() => void add('terminal', shell)}>
                      {shell}
                    </button>
                  ))}
                  {addMenuKinds.map((kind) => (
                    <button key={kind} role="menuitem" onClick={() => void add(kind)}>
                      {label(kind)}
                    </button>
                  ))}
                </div>
              )}
            </div>
          }
        />
      </aside>
    )
  }
  return (
    <aside
      aria-label={zh ? '工作区工具' : 'Workspace tools'}
      className={'workspace-tools' + (l.big ? ' tools-large' : '')}
      style={{ width: l.width ?? '44vw' }}
    >
      <div
        className="tools-grip"
        role="separator"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label={zh ? '面板宽度' : 'Panel width'}
        aria-valuemin={340}
        aria-valuemax={Math.max(340, window.innerWidth - 260)}
        aria-valuenow={width}
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) resize(window.innerWidth - e.clientX)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault()
            resize(width + (e.key === 'ArrowLeft' ? 20 : -20))
          }
        }}
      />
      <div
        className="tools-bar"
        ref={header}
        onKeyDown={(e) => {
          if (menu && e.key === 'Escape') {
            e.stopPropagation()
            e.preventDefault()
            setMenu(undefined)
            header.current?.querySelector<HTMLElement>('[aria-expanded=true]')?.focus()
          }
          if (menu && ['ArrowDown', 'ArrowUp'].includes(e.key)) {
            e.preventDefault()
            const rows = Array.from(
              header.current!.querySelectorAll<HTMLElement>('[role=menuitem]')
            )
            rows[
              (rows.indexOf(document.activeElement as HTMLElement) +
                (e.key === 'ArrowDown' ? 1 : -1) +
                rows.length) %
                rows.length
            ]?.focus()
          }
        }}
      >
        <div
          role="tablist"
          aria-label={zh ? '工具标签页' : 'Tool tabs'}
          className="tools-tabs"
          onWheel={(e) => {
            if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY
          }}
        >
          {l.tabs.map((tab, i) => {
            const name = tabName(tab)
            return (
              <div key={tab.key} className={'tools-tab' + (tab.key === selected ? ' current' : '')}>
                <button
                  type="button"
                  role="tab"
                  id={'tools-tab-' + i}
                  aria-controls="tools-content"
                  aria-selected={selected === tab.key}
                  tabIndex={selected === tab.key ? 0 : -1}
                  title={tab.target?.path ?? name}
                  onClick={() => {
                    setMenu(undefined)
                    d.open(tab)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Delete') {
                      e.preventDefault()
                      void close(tab)
                      return
                    }
                    const n = l.tabs.length
                    const j = (
                      {
                        ArrowLeft: (i + n - 1) % n,
                        ArrowRight: (i + 1) % n,
                        Home: 0,
                        End: n - 1
                      } as Record<string, number>
                    )[e.key]
                    if (j !== undefined) {
                      e.preventDefault()
                      d.open(l.tabs[j])
                      document.getElementById('tools-tab-' + j)?.focus()
                    }
                  }}
                >
                  <Icon className="tools-glyph" name={tabIcons[tab.kind]} size={15} />
                  {tab.kind === 'terminal' && <span className="tools-text-glyph">›_ </span>}
                  <span className="tools-tab-label">{name}</span>
                </button>
                <button
                  className="tools-x"
                  aria-label={(zh ? '关闭 ' : 'Close ') + name}
                  title={(zh ? '关闭 ' : 'Close ') + name}
                  onClick={() => void close(tab)}
                >
                  <Icon className="tools-glyph" name="x" size={12} />
                  <span className="tools-text-glyph">×</span>
                </button>
              </div>
            )
          })}
        </div>
        {(['add', 'more'] as const).map((k) => (
          <button
            key={k}
            className={'tools-' + k}
            aria-label={
              k === 'add' ? (zh ? '新建标签页' : 'New tab') : zh ? '更多操作' : 'More actions'
            }
            aria-haspopup="menu"
            title={k === 'add' ? (zh ? '新建标签页' : 'New tab') : zh ? '更多操作' : 'More actions'}
            aria-expanded={menu === k}
            onClick={() => setMenu(menu === k ? undefined : k)}
          >
            <Icon className="tools-glyph" name={k === 'add' ? 'plus' : 'more'} size={16} />
            <span className="tools-text-glyph">{k === 'add' ? '＋' : '···'}</span>
          </button>
        ))}
        {menu && (
          <div
            role="menu"
            className={'tools-menu ' + menu}
            onBlur={(e) => {
              if (e.relatedTarget && !header.current?.contains(e.relatedTarget)) setMenu(undefined)
            }}
          >
            {menu === 'add' ? (
              <>
                {d.apps
                  ?.filter((e) => e.surface === 'aux_pane')
                  .map((entry) => (
                    <button
                      role="menuitem"
                      key={entry.id}
                      title={entry.server}
                      onClick={() => {
                        setMenu(undefined)
                        d.openApp?.(entry)
                      }}
                    >
                      {entry.title}
                    </button>
                  ))}
                {(state.shells ?? ['PowerShell']).map((shell) => (
                  <button role="menuitem" key={shell} onClick={() => void add('terminal', shell)}>
                    {shell}
                  </button>
                ))}
                {addMenuKinds.map((kind) => (
                  <button key={kind} role="menuitem" onClick={() => void add(kind)}>
                    {label(kind)}
                  </button>
                ))}
              </>
            ) : (
              <>
                {item?.shell && (
                  <button
                    role="menuitem"
                    onClick={() => {
                      setMenu(undefined)
                      window.dispatchEvent(new Event('agy:terminal-actions'))
                    }}
                  >
                    {zh ? '终端操作' : 'Terminal actions'}
                  </button>
                )}
                <button
                  role="menuitem"
                  onClick={() => {
                    setMenu(undefined)
                    patch({ big: !l.big })
                  }}
                >
                  {l.big ? (zh ? '恢复大小' : 'Restore') : zh ? '展开' : 'Expand'}
                </button>
                <button
                  role="menuitem"
                  onClick={() => {
                    setMenu(undefined)
                    d.toggle()
                  }}
                >
                  {zh ? '收起工具' : 'Hide tools'}
                </button>
              </>
            )}
          </div>
        )}
      </div>
      {error && (
        <div role="alert" className="tools-error">
          {error}
        </div>
      )}
      <div
        className="tools-content"
        role="tabpanel"
        id="tools-content"
        aria-labelledby={'tools-tab-' + l.tabs.findIndex((t) => t.key === selected)}
      >
        {children}
        {l.tabs.map(
          (tab) =>
            tab.app && (
              <McpPanel
                key={tab.key}
                api={d.api}
                sessionId={d.id}
                entry={tab.app}
                hidden={selected !== tab.key}
              />
            )
        )}
        {active?.kind === 'terminal' && (
          <section
            className="dev-pane dev-term"
            aria-label={zh ? '集成终端' : 'Integrated terminal'}
          >
            {item ? (
              <TerminalSurface key={item.id} dock={d} item={item} act={act} />
            ) : error ? (
              <button onClick={() => void add('terminal')}>
                {zh ? '新建终端' : 'New terminal'}
              </button>
            ) : null}
          </section>
        )}
        {active?.kind === 'browser' && active.resource === pageId && pageId && (
          <BrowserPanel key={pageId} dock={d} />
        )}
        {active &&
          ['plan', 'tasks', 'parallel', 'schedule', 'review', 'pr'].includes(active.kind) && (
            <WorkPanel
              key={active.kind}
              dock={d}
              view={view}
              catalogOptions={catalogOptions}
              kind={active.kind}
              dev={state}
              act={act}
              onDiff={onDiff}
              onActivate={onActivate}
            />
          )}
      </div>
    </aside>
  )
}
