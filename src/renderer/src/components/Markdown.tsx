import ReactMarkdown, { defaultUrlTransform } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { fileUrlToPath } from '../../../shared/paths'

/** Agent text. Links never navigate the app window: http(s) opens externally, file:// shows its local path. */
export function Markdown({ text }: { text: string }): React.JSX.Element {
  return (
    <div className="markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        // Keep react-markdown's sanitizer (drops javascript: etc.); additionally allow file:.
        urlTransform={(url) => (/^file:/i.test(url) ? url : defaultUrlTransform(url))}
        components={{
          a({ href, children }) {
            const local = href ? fileUrlToPath(href) : null
            return (
              <a
                href={href}
                title={local ?? href}
                className={local ? 'local-link' : undefined}
                onClick={(e) => {
                  e.preventDefault()
                  if (href && /^https?:/i.test(href)) window.open(href, '_blank')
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
