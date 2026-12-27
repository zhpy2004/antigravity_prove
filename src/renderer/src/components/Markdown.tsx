import {
  Children,
  createContext,
  isValidElement,
  memo,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react'
import ReactMarkdown, {
  defaultUrlTransform,
  type Components,
  type UrlTransform
} from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { splitMarkdownBlocks } from '../../../shared/markdown-blocks'
import type { AgyApi } from '../../../shared/ipc-contract'
import { FilePreviewContext, fileTarget } from '../file-links'
import { useI18n } from '../i18n'
import { copyText } from '../menu-actions'
import { remarkAgentEmbeds, remarkLocalLinks } from '../remark-local-links'
import { CodeInk } from './CodeInk'
import { Icon } from './Icon'
import { SkillWidget } from './SkillWidget'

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

function extractCodeText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (!Array.isArray(node)) return ''
  return node.map(extractCodeText).join('')
}

function MarkdownPre({ children }: React.ComponentProps<'pre'>): React.JSX.Element {
  const { t } = useI18n()
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    },
    []
  )
  const child = Children.toArray(children).find((c) => isValidElement(c))
  const childProps = isValidElement<{ className?: string; children?: ReactNode }>(child)
    ? child.props
    : undefined
  const lang = childProps?.className?.match(/(?:^|\s)language-([\w-]+)/i)?.[1]?.toLowerCase() ?? ''
  const raw = childProps ? extractCodeText(childProps.children) : extractCodeText(children)
  const handleCopy = (): void => {
    void copyText(raw).then((ok) => {
      if (!ok) return
      setCopied(true)
      if (timerRef.current) clearTimeout(timerRef.current)
      timerRef.current = setTimeout(() => {
        timerRef.current = null
        setCopied(false)
      }, 1500)
    })
  }
  return (
    <div className="code-block">
      <div className="code-head">
        <span className="code-lang">{lang || 'text'}</span>
        <button
          type="button"
          className={copied ? 'code-copy copied' : 'code-copy'}
          aria-label={copied ? t('copied') : t('copyCode')}
          onClick={handleCopy}
        >
          <Icon name={copied ? 'check' : 'copy'} size={12} />
          <span>{copied ? t('copied') : t('copy')}</span>
        </button>
      </div>
      <pre>{children}</pre>
    </div>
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

// A document preview must not fetch embedded URLs or read arbitrary local files.
function DocImage({ alt }: { alt?: string }): React.JSX.Element {
  return <span>{alt}</span>
}

const REMARK_PLUGINS_PLAIN = [remarkGfm, remarkLocalLinks]
const REMARK_PLUGINS_INTERACTIVE = [remarkGfm, remarkLocalLinks, remarkAgentEmbeds]

const urlTransformPlain: UrlTransform = (url, key) =>
  key === 'href' && fileTarget(url) ? url : defaultUrlTransform(url)

const urlTransformInteractive: UrlTransform = (url, key) =>
  key === 'href' && (fileTarget(url) || swarm(url) || widget(url)) ? url : defaultUrlTransform(url)

const COMPONENTS_BASE: Components = {
  a: DesktopLink,
  pre: MarkdownPre,
  code: MarkdownCode
}

const COMPONENTS_DOC: Components = {
  img: DocImage,
  a: DesktopLink,
  pre: MarkdownPre,
  code: MarkdownCode
}

const MarkdownBlock = memo(function MarkdownBlock({
  text,
  interactive,
  isDoc
}: {
  text: string
  interactive: boolean
  isDoc: boolean
}): React.JSX.Element {
  return (
    <ReactMarkdown
      remarkPlugins={interactive ? REMARK_PLUGINS_INTERACTIVE : REMARK_PLUGINS_PLAIN}
      urlTransform={interactive ? urlTransformInteractive : urlTransformPlain}
      components={isDoc ? COMPONENTS_DOC : COMPONENTS_BASE}
    >
      {text}
    </ReactMarkdown>
  )
})

/**
 * Keep local links inside the app and resolve document links relative to their Markdown file.
 * While `live`, completed top-level blocks parse and highlight once while only the tail updates.
 */
export const Markdown = memo(function Markdown({
  text,
  api,
  sessionId,
  documentPath,
  live = false
}: {
  text: string
  api?: AgyApi
  sessionId?: string
  documentPath?: string
  live?: boolean
}): React.JSX.Element {
  const interactive = !!(api && sessionId && !documentPath)
  const isDoc = !!documentPath
  const linkValue = useMemo(
    () => ({ api, sessionId, documentPath }),
    [api, sessionId, documentPath]
  )
  const split = useMemo(() => (live ? splitMarkdownBlocks(text) : null), [live, text])
  return (
    <LinkContext.Provider value={linkValue}>
      <div className="markdown">
        {split ? (
          <>
            {split.completed.map((block, i) => (
              <div key={i} className="stream-fade">
                <MarkdownBlock text={block} interactive={interactive} isDoc={isDoc} />
              </div>
            ))}
            {split.tail && (
              <div key="tail" className="stream-fade">
                <MarkdownBlock text={split.tail} interactive={interactive} isDoc={isDoc} />
              </div>
            )}
          </>
        ) : (
          <MarkdownBlock key="full" text={text} interactive={interactive} isDoc={isDoc} />
        )}
      </div>
    </LinkContext.Provider>
  )
})
