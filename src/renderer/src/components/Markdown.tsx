import { createContext, useContext } from 'react'
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { FilePreviewContext, fileTarget } from '../file-links'
import { SkillWidget } from './SkillWidget'
import { CodeInk } from './CodeInk'
import type { AgyApi } from '../../../shared/ipc-contract'
import { remarkAgentEmbeds, remarkLocalLinks } from '../remark-local-links'

const swarm = (href: string): boolean => /^sidecar:\/\/(?:swarm\/)?swarm_board\/?$/i.test(href)
const widget = (href: string): string | undefined =>
  /^agy-embed:file:\/\/\/[^<>\r\n]+\.html?$/i.test(href)
    ? fileTarget(href.slice('agy-embed:'.length))?.path
    : undefined

const LinkContext = createContext<{ api?: AgyApi; sessionId?: string; documentPath?: string }>({})
// Keep the component identity stable when later tokens arrive. Recreating this renderer
// would discard the iframe and its interactive state on every transcript update.
function DesktopLink({
  href,
  children
}: {
  href?: string
  children?: React.ReactNode
}): React.JSX.Element {
  const { api, sessionId, documentPath } = useContext(LinkContext)
  const interactive = api && sessionId && !documentPath
  const open = useContext(FilePreviewContext)

  if (interactive && href && swarm(href))
    return (
      <button
        type="button"
        className="btn"
        onClick={() => window.dispatchEvent(new CustomEvent('agy:swarm', { detail: sessionId }))}
      >
        {children}
      </button>
    )
  const path = interactive && href ? widget(href) : undefined
  if (api && sessionId && path)
    return <SkillWidget key={sessionId + path} path={path} api={api} sessionId={sessionId} />
  const local = fileTarget(href ?? '', documentPath)
  return (
    <a
      href={local ? '#' : href}
      title={local?.path ?? href}
      className={local ? 'local-link' : undefined}
      data-local-path={local?.path}
      onClick={(e) => {
        e.preventDefault()
        if (local) open(local, e.currentTarget)
        else if (href && /^https?:/i.test(href)) window.open(href, '_blank')
      }}
    >
      {children}
    </a>
  )
}
/** Keep local links inside the app and resolve document links relative to their Markdown file. */
export function Markdown({
  text,
  api,
  sessionId,
  documentPath
}: {
  text: string
  api?: AgyApi
  sessionId?: string
  documentPath?: string
}): React.JSX.Element {
  const interactive = api && sessionId && !documentPath
  return (
    <LinkContext.Provider value={{ api, sessionId, documentPath }}>
      <div className="markdown">
        <ReactMarkdown
          remarkPlugins={
            interactive
              ? [remarkGfm, remarkLocalLinks, remarkAgentEmbeds]
              : [remarkGfm, remarkLocalLinks]
          }
          urlTransform={(url, key) =>
            key === 'href' && (fileTarget(url) || (interactive && (swarm(url) || widget(url))))
              ? url
              : defaultUrlTransform(url)
          }
          components={{
            // A document preview must not fetch embedded URLs or read arbitrary local files.
            ...(documentPath ? { img: ({ alt }: { alt?: string }) => <span>{alt}</span> } : {}),
            a: DesktopLink,
            code: MarkdownCode
          }}
        >
          {text}
        </ReactMarkdown>
      </div>
    </LinkContext.Provider>
  )
}

function MarkdownCode({ className, children }: React.ComponentProps<'code'>): React.JSX.Element {
  const lang = className?.match(/(?:^|\s)language-([\w-]+)/i)?.[1]?.toLowerCase()
  return (
    <code className={className}>
      {lang && typeof children === 'string' ? (
        <CodeInk text={children} language={lang} />
      ) : (
        children
      )}
    </code>
  )
}
