import { useEffect, useState, useRef, useCallback, useContext } from 'react'
import type { AgyApi } from '../../../shared/ipc-contract'
import type { McpAppCard, McpAppResult, McpAppEntry } from '../../../shared/extensions'
import { FilePreviewContext } from '../file-links'
import { useI18n } from '../i18n'
import { folderName } from '../../../shared/paths'
import './skill-widget.css'

interface Props {
  api: AgyApi
  sessionId: string
}
type View = NonNullable<McpAppResult['view']>
function AppFrame({
  api,
  sessionId,
  view,
  card,
  fail,
  surface
}: Props & {
  view: View
  card: McpAppCard
  fail: () => void
  surface?: McpAppEntry['surface']
}): React.JSX.Element {
  const frame = useRef<HTMLIFrameElement>(null)
  const preview = useContext(FilePreviewContext)
  const show = useRef(preview)
  useEffect(() => {
    show.current = preview
  }, [preview])
  useEffect(() => {
    const node = frame.current
    if (!node) return
    let live = true,
      disconnect: (() => void) | undefined
    void Promise.all([import('../mcp-app-host'), api.appInfo()])
      .then(([{ connectApp }, { appVersion }]) => {
        if (!live) return
        disconnect = connectApp({
          api,
          sessionId,
          card: { id: card.id, server: card.server, tool: card.tool },
          view,
          node,
          version: appVersion,
          fail,
          surface,
          showFile: (path) => show.current({ path }, node)
        })
      })
      .catch(() => {
        if (live) fail()
      })
    return () => {
      live = false
      disconnect?.()
    }
  }, [api, sessionId, card.id, card.server, card.tool, view, fail, surface])
  return (
    <iframe
      ref={frame}
      data-app=""
      style={{ border: view.border === false ? 'none' : undefined }}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      title={card.tool}
    />
  )
}

export function McpPanel({
  api,
  sessionId,
  entry,
  hidden
}: Props & { entry: McpAppEntry; hidden: boolean }): React.JSX.Element {
  const zh = useI18n().lang === 'zh'
  const [view, set] = useState<View>()
  const [error, mark] = useState(false)
  const [retry, bump] = useState(0)
  const fail = useCallback(() => {
    mark(true)
    set(undefined)
  }, [])
  useEffect(() => {
    let live = true,
      handle: string | undefined
    const release = (): void => {
      if (handle) void api.mcpApp(sessionId, { kind: 'close', id: handle }).catch(() => {})
    }
    // Delay until React's effect cleanup has settled. Never call a launch tool twice in StrictMode.
    const timer = setTimeout(() => {
      void api
        .mcpApp(sessionId, { kind: 'launch', id: entry.id })
        .then((r) => {
          handle = r.view?.id
          if (!live) {
            release()
            return
          }
          if (!r.view?.url.startsWith('agy-widget://preview/') || !handle) {
            fail()
            return
          }
          set(r.view)
        })
        .catch(() => {
          if (live) fail()
        })
    }, 0)
    return () => {
      clearTimeout(timer)
      live = false
      release()
    }
  }, [api, sessionId, entry.id, fail, retry])
  return (
    <section className="mcp-panel" aria-label={entry.title} hidden={hidden}>
      {view ? (
        <AppFrame
          api={api}
          sessionId={sessionId}
          card={entry}
          surface={entry.surface}
          view={view}
          fail={fail}
        />
      ) : error ? (
        <div role="alert">
          {zh ? '应用未打开' : 'App unavailable'}{' '}
          <button
            className="btn"
            onClick={() => {
              mark(false)
              bump((n) => n + 1)
            }}
          >
            {zh ? '重试' : 'Retry'}
          </button>
        </div>
      ) : (
        <span role="status">{zh ? '正在打开应用…' : 'Opening app…'}</span>
      )}
    </section>
  )
}
export function SkillWidget({
  api,
  sessionId,
  path,
  card
}: { path?: string; card?: McpAppCard } & Props): React.JSX.Element {
  const zh = useI18n().lang === 'zh'
  const [view, setView] = useState<View>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const failed = useCallback(() => {
    setError(true)
    setView(undefined)
  }, [])
  const cardId = card?.id
  useEffect(() => {
    if (!view || !cardId) return
    return () => {
      void api.mcpApp(sessionId, { kind: 'close', id: cardId }).catch(() => {})
    }
  }, [api, sessionId, cardId, view])
  const label = card ? card.server + ' · ' + card.tool : folderName(path ?? '')
  const toggle = async (): Promise<void> => {
    if (view) {
      setView(undefined)
      return
    }
    setBusy(true)
    setError(false)
    try {
      const next = card
        ? (await api.mcpApp(sessionId, { kind: 'open', id: card.id })).view
        : { url: await api.widgetPreview(sessionId, path!), input: {}, result: {} }
      if (!next || !next.url.startsWith('agy-widget://preview/')) throw Error()
      setView(next)
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <span className="skill-widget">
      <button
        className="btn"
        type="button"
        aria-expanded={!!view}
        disabled={busy}
        onClick={() => void toggle()}
      >
        {view ? (zh ? '收起' : 'Collapse') : zh ? '交互预览' : 'Interactive preview'} · {label}
      </button>
      {error && (
        <span role="alert">
          {zh
            ? '无法打开预览，请检查文件或服务权限。'
            : 'Preview unavailable. Check the file or service permissions.'}
        </span>
      )}
      {view &&
        (card ? (
          <AppFrame api={api} sessionId={sessionId} card={card} view={view} fail={failed} />
        ) : (
          <iframe
            title={label}
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            src={view.url}
          />
        ))}
    </span>
  )
}

export function McpAppCards({
  api,
  sessionId,
  revision
}: Props & { revision: number }): React.JSX.Element {
  const [cards, set] = useState<McpAppCard[]>([])
  useEffect(() => {
    let live = true
    const sync = (): void => {
      void api.mcpApp(sessionId, { kind: 'list' }).then(
        (r) => {
          if (live) set(r.cards ?? [])
        },
        () => {
          if (live) set([])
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
  }, [api, sessionId, revision])
  return (
    <>
      {cards.map((card) => (
        <SkillWidget key={card.id} card={card} sessionId={sessionId} api={api} />
      ))}
    </>
  )
}
