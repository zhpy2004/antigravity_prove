import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { AgyApi, FilePreview } from '../../../shared/ipc-contract'
import { folderName } from '../../../shared/paths'
import type { FileTarget } from '../file-links'
import { useI18n } from '../i18n'
import { Icon } from './Icon'
import { Markdown } from './Markdown'
import { DocumentPages } from './DocumentPages'

const ERRORS = {
  tooLarge: 'previewLarge',
  unsupported: 'previewUnsupported',
  unavailable: 'previewUnavailable',
  officeMissing: 'previewOfficeMissing',
  officeBusy: 'previewOfficeBusy',
  documentFailed: 'previewDocumentFailed',
  denied: 'previewDenied'
} as const

/** Group lines in a single text node per column, even for large generated files. */
const Source = memo(function Source({
  text,
  line
}: {
  text: string
  line?: number
}): React.JSX.Element {
  const active = useRef<HTMLElement>(null)
  const lines = text.split(/\r\n?|\n/)
  const selected = line && line <= lines.length ? line : null
  useLayoutEffect(() => {
    active.current?.scrollIntoView?.({ block: 'center' })
  }, [selected])
  return (
    <pre className="preview-code">
      <span aria-hidden="true">{lines.map((_, i) => i + 1).join('\n')}</span>
      <code>
        {selected ? (
          <>
            {selected > 1 && lines.slice(0, selected - 1).join('\n') + '\n'}
            <mark ref={active}>{lines[selected - 1] || ' '}</mark>
            {selected < lines.length && '\n' + lines.slice(selected).join('\n')}
          </>
        ) : (
          text
        )}
      </code>
    </pre>
  )
})

const PreviewMarkdown = memo(Markdown)

/** Keyed by the open request so a late response cannot overwrite a newer selection. */
export function FilePreviewPane({
  api,
  sessionId,
  target,
  narrow,
  onClose,
  onFiles
}: {
  api: AgyApi
  sessionId: string
  target: FileTarget
  narrow: boolean
  onClose: () => void
  onFiles: () => void
}): React.JSX.Element {
  const { t } = useI18n()
  const [result, setResult] = useState<FilePreview | null>(null)
  const documentFailed = useCallback(
    (reason: 'tooLarge' | 'documentFailed' = 'documentFailed') =>
      setResult({ kind: 'error', reason }),
    []
  )
  const [expanded, setExpanded] = useState(false)
  const [source, setSource] = useState(!!target.line)
  const close = useRef<HTMLButtonElement>(null)
  const { path, line } = target
  const name = folderName(path)
  useEffect(() => {
    close.current?.focus()
    let stale = false
    api.previewFile(sessionId, path).then(
      (data) => {
        if (!stale) setResult(data)
      },
      () => {
        if (!stale) setResult({ kind: 'error', reason: 'unavailable' })
      }
    )
    return () => {
      stale = true
    }
  }, [api, sessionId, path])

  // Handle Esc before Composer's window listener can cancel a running agent.
  useEffect(() => {
    const escape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
      event.preventDefault()
      if (expanded && !narrow) setExpanded(false)
      else onClose()
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [expanded, narrow, onClose])

  const sizeLabel = t(expanded ? 'previewShrink' : 'previewExpand')
  const closeLabel = t(narrow ? 'previewBack' : 'previewClose')
  function content(): React.JSX.Element {
    if (!result) return <p role="status">{t('loading')}</p>
    if (result.kind === 'error')
      return (
        <div className="preview-error" role="status">
          <p>{t(ERRORS[result.reason])}</p>
          <button type="button" className="btn" onClick={onFiles}>
            {t('previewFiles')}
          </button>
        </div>
      )
    if (result.kind === 'pdf') return <DocumentPages data={result.data} onError={documentFailed} />
    if (result.kind === 'image')
      return (
        <img
          src={result.url}
          alt={name}
          onError={() => setResult({ kind: 'error', reason: 'unsupported' })}
        />
      )
    if (!result.text) return <p role="status">{t('previewEmpty')}</p>
    if (result.kind === 'markdown' && !source)
      return <PreviewMarkdown text={result.text} documentPath={path} />
    return <Source text={result.text} line={line} />
  }
  return (
    <aside
      className={'file-preview' + (expanded || narrow ? ' full' : '')}
      aria-label={t('filePreview')}
    >
      <div className="preview-head">
        <Icon name="file" />
        <strong className="file-name" title={path}>
          {name}
        </strong>
        {!narrow && (
          <button
            type="button"
            className="icon-button"
            title={sizeLabel}
            aria-label={sizeLabel}
            onClick={() => setExpanded(!expanded)}
          >
            <Icon name={expanded ? 'shrink' : 'expand'} />
          </button>
        )}
        <button
          type="button"
          ref={close}
          className="icon-button"
          title={closeLabel}
          aria-label={closeLabel}
          onClick={onClose}
        >
          <Icon name={narrow ? 'chevronLeft' : 'x'} />
        </button>
      </div>
      <div className="preview-path">
        <span title={path}>{path}</span>
        {result?.kind === 'markdown' && (
          <button type="button" onClick={() => setSource(!source)}>
            {t(source ? 'previewRender' : 'previewSource')}
          </button>
        )}
      </div>
      <div className="preview-body" key={String(source)} tabIndex={0}>
        {content()}
      </div>
    </aside>
  )
}
