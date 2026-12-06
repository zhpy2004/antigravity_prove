import { useContext } from 'react'
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { FilePreviewContext, fileTarget } from '../file-links'
import { remarkLocalLinks } from '../remark-local-links'

/** Keep local links inside the app and resolve document links relative to their Markdown file. */
export function Markdown({
  text,
  documentPath
}: {
  text: string
  documentPath?: string
}): React.JSX.Element {
  const open = useContext(FilePreviewContext)
  return (
    <div className="markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkLocalLinks]}
        urlTransform={(url, key) =>
          key === 'href' && fileTarget(url) ? url : defaultUrlTransform(url)
        }
        components={{
          // A document preview must not fetch embedded URLs or read arbitrary local files.
          ...(documentPath ? { img: ({ alt }: { alt?: string }) => <span>{alt}</span> } : {}),
          a({ href, children }) {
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
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  )
}
