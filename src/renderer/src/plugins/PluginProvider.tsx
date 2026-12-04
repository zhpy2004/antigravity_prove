/* eslint-disable react-refresh/only-export-components --
   The public plugin API is this one module: the provider, its hooks and the slot boundary. */
import {
  Component,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ErrorInfo,
  type ReactNode
} from 'react'
import type { AgyApi } from '../../../shared/ipc-contract'
import type { PluginInfo } from '../../../shared/plugin-api'
import { useI18n } from '../i18n'
import type { RendererHost, RendererPlugin } from './api'
import { addReference } from './references-store'

type ToastSpec = { text: string; action?: { label: string; run(): void } }
type ActiveSession = () => { sessionId: string; cwd?: string } | null

interface PluginsContextValue {
  /** Registered plugins that are switched on and started without error. */
  enabled: RendererPlugin[]
  hostFor(id: string): RendererHost
  /** The main process's plugin list (`pluginList`), empty until it has been read. */
  infos: PluginInfo[]
  /** Every registered renderer plugin, enabled or not (the settings page lists them all). */
  registered: RendererPlugin[]
}

const TOAST_MS = 4000
const MAX_TOASTS = 3

/** What a component outside a provider (tests, previews) sees: no plugins, hosts that do nothing. */
function inertHost(id: string): RendererHost {
  const off = (): Promise<never> => Promise.reject(new Error(`plugin ${id} is not available`))
  return {
    pluginId: id,
    lang: 'en',
    call: off,
    send: off,
    toast: () => {},
    addReference: () => {},
    onEvent: () => () => {},
    revealPath: () => Promise.resolve(),
    activeSession: () => null,
    openSettings: () => {}
  }
}

const NO_PLUGINS: PluginsContextValue = {
  enabled: [],
  hostFor: inertHost,
  infos: [],
  registered: []
}

const PluginsContext = createContext<PluginsContextValue>(NO_PLUGINS)
const ToastContext = createContext<(t: ToastSpec) => void>(() => {})

export function usePlugins(): Pick<PluginsContextValue, 'enabled' | 'hostFor' | 'infos'> {
  return useContext(PluginsContext)
}

/** Every registered renderer plugin, whether switched on or not (for the settings page). */
export function useRegisteredPlugins(): RendererPlugin[] {
  return useContext(PluginsContext).registered
}

export function useToast(): (t: ToastSpec) => void {
  return useContext(ToastContext)
}

export function PluginProvider({
  api,
  plugins,
  children,
  activeSession,
  openSettings
}: {
  api: AgyApi
  plugins: RendererPlugin[]
  children: ReactNode
  activeSession: ActiveSession
  openSettings: () => void
}): React.JSX.Element {
  const { lang, t } = useI18n()
  const [infos, setInfos] = useState<PluginInfo[]>([])
  const [toasts, setToasts] = useState<(ToastSpec & { id: number })[]>([])

  const enabled = useMemo(
    () =>
      plugins.filter((p) => {
        const info = infos.find((i) => i.id === p.manifest.id)
        return !!info && info.enabled && !info.failed
      }),
    [plugins, infos]
  )

  // Everything the long-lived host objects read at call time, so the objects can stay stable.
  const latest = useRef({ api, lang, activeSession, openSettings, enabled })
  // A layout effect, not a passive one: a slot that mounts in the same commit as `enabled`
  // changing runs its own mount effects before this component's passive effects.
  useLayoutEffect(() => {
    latest.current = { api, lang, activeSession, openSettings, enabled }
  })
  const subs = useRef(new Map<string, Set<(event: string, data: unknown) => void>>())

  const timers = useRef(new Set<ReturnType<typeof setTimeout>>())
  const nextToast = useRef(0)
  const toast = useCallback((spec: ToastSpec): void => {
    const id = ++nextToast.current
    setToasts((l) => [...l.slice(-(MAX_TOASTS - 1)), { ...spec, id }])
    const timer = setTimeout(() => {
      timers.current.delete(timer)
      setToasts((l) => l.filter((x) => x.id !== id))
    }, TOAST_MS)
    timers.current.add(timer)
  }, [])
  useEffect(() => {
    const live = timers.current
    return () => {
      for (const timer of live) clearTimeout(timer)
      live.clear()
    }
  }, [])

  useEffect(() => {
    let live = true
    let seq = 0
    const load = async (): Promise<void> => {
      const mine = ++seq
      try {
        const list = await api.pluginList()
        if (live && mine === seq) setInfos(list)
      } catch (e) {
        console.error('[plugins] could not read the plugin list', e)
      }
    }
    const off = api.onHost((e) => {
      if (e.type === 'plugins') void load()
      else if (e.type === 'plugin') {
        // A plugin only hears its own broadcasts, and only while it is switched on.
        if (!latest.current.enabled.some((p) => p.manifest.id === e.pluginId)) return
        for (const cb of [...(subs.current.get(e.pluginId) ?? [])]) {
          try {
            cb(e.event, e.data)
          } catch (err) {
            console.error(`[plugins] plugin "${e.pluginId}" event handler failed`, err)
          }
        }
      }
    })
    void load()
    return () => {
      live = false
      off()
    }
  }, [api])

  const hosts = useRef(new Map<string, RendererHost>())
  const hostFor = useCallback(
    (id: string): RendererHost => {
      const known = hosts.current.get(id)
      if (known) return known
      const on = (): boolean => latest.current.enabled.some((p) => p.manifest.id === id)
      const off = (): Promise<never> => Promise.reject(new Error(`plugin ${id} is switched off`))
      const host: RendererHost = {
        pluginId: id,
        get lang() {
          return latest.current.lang
        },
        call<T = unknown>(method: string, ...args: unknown[]): Promise<T> {
          if (!on()) return off()
          return latest.current.api.pluginCall(id, method, ...args) as Promise<T>
        },
        send: (sessionId, text) => (on() ? latest.current.api.send(sessionId, text) : off()),
        toast: (spec) => {
          if (on()) toast(spec)
        },
        // A plugin's blocks are recognised by tag, so it may only use tags that start with its id.
        addReference: (sessionId, ref) => {
          if (!on()) return
          if (!ref.tag.startsWith(`${id}-`)) {
            console.warn(
              `[plugins] plugin "${id}" used tag "${ref.tag}"; tags must start with "${id}-"`
            )
            return
          }
          addReference(sessionId, ref)
        },
        onEvent(cb) {
          let set = subs.current.get(id)
          if (!set) subs.current.set(id, (set = new Set()))
          set.add(cb)
          return () => void set.delete(cb)
        },
        revealPath: (path) => (on() ? latest.current.api.revealPath(path) : Promise.resolve()),
        activeSession: () => (on() ? latest.current.activeSession() : null),
        openSettings: () => {
          if (on()) latest.current.openSettings()
        }
      }
      hosts.current.set(id, host)
      return host
    },
    [toast]
  )

  const value = useMemo<PluginsContextValue>(
    () => ({ enabled, hostFor, infos, registered: plugins }),
    [enabled, hostFor, infos, plugins]
  )

  return (
    <PluginsContext.Provider value={value}>
      <ToastContext.Provider value={toast}>
        {children}
        <div className="toast-region" role="group" aria-label={t('pluginToasts')}>
          {toasts.map((x) => (
            <div className="toast" role="status" key={x.id}>
              <span className="toast-text">{x.text}</span>
              {x.action && (
                <button
                  type="button"
                  className="btn toast-action"
                  onClick={() => {
                    setToasts((l) => l.filter((y) => y.id !== x.id))
                    try {
                      x.action?.run()
                    } catch (e) {
                      console.error('[plugins] toast action failed', e)
                    }
                  }}
                >
                  {x.action.label}
                </button>
              )}
            </div>
          ))}
        </div>
      </ToastContext.Provider>
    </PluginsContext.Provider>
  )
}

/** Hides a failing plugin slot (renders nothing) so the rest of the app keeps working. */
export class SlotBoundary extends Component<
  { pluginId: string; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false }

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(
      `[plugins] a slot of plugin "${this.props.pluginId}" failed and was hidden`,
      error,
      info.componentStack
    )
  }

  render(): ReactNode {
    return this.state.failed ? null : this.props.children
  }
}
