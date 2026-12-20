import type { ScheduleDraft } from './schedule-fields'
import { useEffect, useState, useCallback } from 'react'
import type { AgyApi } from '../../../shared/ipc-contract'
import type { Attachment } from '../../../shared/types'
import type { FileTarget } from '../file-links'
import type { McpAppEntry } from '../../../shared/extensions'
export type Pane =
  | 'mcpApp'
  | 'browser'
  | 'terminal'
  | 'file'
  | 'diff'
  | 'plan'
  | 'tasks'
  | 'parallel'
  | 'schedule'
  | 'review'
  | 'pr'
  | 'activity'
export interface ToolTab {
  key: string
  kind: Pane
  app?: McpAppEntry
  target?: FileTarget
  title?: string
  resource?: string
  trigger?: HTMLElement
}
type Layout = {
  scheduleDraft?: ScheduleDraft
  scheduleRequest?: string
  tabs: ToolTab[]
  current?: string
  hidden?: boolean
  big?: boolean
  activityWide?: boolean
  server?: string
  width?: number
  browser?: string
  terminal?: string
}
const blank: Layout = { tabs: [] }
export function useDevDock(api: AgyApi, id: string | undefined): Dock {
  const [layouts, setLayouts] = useState<Record<string, Layout>>({})
  const layout = id ? (layouts[id] ?? blank) : blank
  const active = layout.hidden ? undefined : layout.tabs.find((t) => t.key === layout.current)
  const patch = useCallback(
    (change: Partial<Layout> | ((old: Layout) => Partial<Layout>), key = id) => {
      if (!key) return
      setLayouts((all) => {
        const old = all[key] ?? blank
        return {
          ...all,
          [key]: { ...old, ...(typeof change === 'function' ? change(old) : change) }
        }
      })
    },
    [id]
  )
  const open = useCallback(
    (tab: ToolTab, key = id) => {
      patch((old) => {
        const match = old.tabs.find(
          (t) =>
            t.key === tab.key ||
            (t.kind === tab.kind && tab.resource && tab.resource === t.resource)
        )
        const next = match ? { ...match, ...tab, key: match.key } : tab
        return {
          tabs: match ? old.tabs.map((t) => (t === match ? next : t)) : [...old.tabs, next],
          current: next.key,
          hidden: false,
          ...(next.kind === 'browser' || next.kind === 'terminal' ? { [next.kind]: next.key } : {})
        }
      }, key)
    },
    [patch, id]
  )
  const close = useCallback(
    (key: string) => {
      patch((old) => {
        const index = old.tabs.findIndex((t) => t.key === key)
        const tabs = old.tabs.filter((t) => t.key !== key)
        const current = old.current === key ? tabs[Math.max(0, index - 1)]?.key : old.current
        return { tabs, current, big: tabs.length ? old.big : false }
      })
    },
    [patch]
  )
  const show = useCallback(
    (pane: 'terminal' | 'browser', key = id, resource?: string) => {
      patch((old) => {
        const found =
          old.tabs.find(
            (t) => t.kind === pane && (resource ? t.resource === resource : t.key === old[pane])
          ) ?? (!resource ? old.tabs.find((t) => t.kind === pane) : undefined)
        const tab = found ?? { kind: pane, key: resource ?? pane, resource }
        return {
          tabs: found ? old.tabs : [...old.tabs, tab],
          hidden: false,
          current: tab.key,
          [pane]: tab.key
        }
      }, key)
    },
    [patch, id]
  )
  useEffect(() => {
    const toggleSwarm = (e: Event): void => {
      if (!id || (e as CustomEvent).detail !== id) return
      if (active?.kind === 'parallel') patch({ hidden: true })
      else open({ kind: 'parallel', key: 'parallel' })
    }
    window.addEventListener('agy:swarm', toggleSwarm)
    return () => window.removeEventListener('agy:swarm', toggleSwarm)
  }, [id, active, open, patch])
  const [catalog, setCatalog] = useState<{ id: string; entries: McpAppEntry[] }>()
  useEffect(() => {
    if (!id) return
    let live = true,
      sequence = 0
    const accept = (expected: number, entries: McpAppEntry[]): void => {
      if (!live || expected !== sequence) return
      setCatalog({ id, entries })
      setLayouts((old) => {
        const l = old[id]
        if (!l) return old
        const tabs = l.tabs.filter((t) => !t.app || entries.some((e) => e.id === t.app?.id))
        if (tabs.length === l.tabs.length) return old
        const current = tabs.some((t) => t.key === l.current) ? l.current : tabs[0]?.key
        return { ...old, [id]: { ...l, tabs, current, big: current === l.current && l.big } }
      })
    }
    const sync = (): void => {
      const expected = ++sequence
      void api.mcpApp(id, { kind: 'list' }).then(
        (r) => {
          accept(expected, r.entries ?? [])
        },
        () => {
          accept(expected, [])
        }
      )
    }
    sync()
    const off = api.onHost((e) => {
      if (e.type === 'mcp') sync()
    })
    return () => {
      live = false
      off()
    }
  }, [api, id])
  const apps = catalog?.id === id ? catalog?.entries : undefined
  const openApp = (app: McpAppEntry): void => {
    open({ key: 'app:' + app.id, kind: 'mcpApp', title: app.title, app })
    patch({ big: app.surface === 'global' })
  }
  const currentKey = layout.current
  const toggle = useCallback(
    (pane?: 'terminal' | 'browser') => {
      if (active && (!pane || active.kind === pane)) patch({ hidden: true })
      else if (!pane && currentKey) patch({ hidden: false })
      else show(pane ?? 'terminal')
    },
    [active, currentKey, patch, show]
  )
  useEffect(
    () =>
      api.onHost((e) => {
        if (e.type !== 'dev') return
        if (e.event === 'shortcut' && e.sessionId === id) {
          if (e.key === 'capture') window.dispatchEvent(new Event('agy:dev-capture'))
          else toggle(e.key)
        }
        if (e.event === 'show') {
          if (e.pane === 'browser' && e.id) patch({ server: e.id }, e.sessionId)
          show(e.pane, e.sessionId, e.pane === 'terminal' ? e.id : undefined)
        }
        if (e.event === 'element' && e.sessionId === id) reference(id, e.text)
      }),
    [api, id, patch, toggle, show]
  )
  useEffect(() => {
    const key = (e: KeyboardEvent): void => {
      if (!id || !e.ctrlKey || e.altKey || e.metaKey || document.querySelector('dialog[open]'))
        return
      if (e.code === 'Backquote' || e.key === '\u0060') {
        e.preventDefault()
        toggle('terminal')
      }
      if (e.shiftKey && e.code === 'KeyB') {
        e.preventDefault()
        toggle('browser')
      }
      if (e.shiftKey && e.code === 'KeyS' && active?.kind === 'browser') {
        e.preventDefault()
        window.dispatchEvent(new Event('agy:dev-capture'))
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [id, toggle, active])
  return { api, id: id ?? '', layout, active, patch, open, close, show, toggle, apps, openApp }
}
export interface Dock {
  apps?: McpAppEntry[]
  openApp?: (entry: McpAppEntry) => void
  api: AgyApi
  id: string
  active?: ToolTab
  layout: Layout
  patch: (change: Partial<Layout> | ((old: Layout) => Partial<Layout>), key?: string) => void
  open: (tab: ToolTab, key?: string) => void
  show: (pane: 'terminal' | 'browser', key?: string, resource?: string) => void
  close: (key: string) => void
  toggle: (pane?: 'terminal' | 'browser') => void
}
export function reference(sessionId: string, text: string, attachment?: Attachment): void {
  window.dispatchEvent(
    new CustomEvent('agy:dev-reference', { detail: { sessionId, text, attachment } })
  )
}
