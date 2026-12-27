import { memo, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { AgyApi, FilePreview } from '../../../shared/ipc-contract'
import { folderName } from '../../../shared/paths'
import { SkillWidget } from './SkillWidget'
import { FilePreviewContext, type FileTarget } from '../file-links'
import { usePathMenu } from './use-path-menu'
import { useI18n } from '../i18n'
import { getPreviewScroll, setPreviewScroll } from '../session-continuity'
import { Icon } from './Icon'
import { Markdown } from './Markdown'
import { drafts, draftKey } from './editor-drafts'
import { TextEditor } from './TextEditor'
import { DocumentPages } from './DocumentPages'
import { fileLanguage, useCodeInk } from '../code-ink-context'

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
  path,
  line
}: {
  text: string
  path: string
  line?: number
}): React.JSX.Element {
  const active = useRef<HTMLElement>(null)
  const lines = text.split(/\r\n?|\n/)
  const selected = line && line <= lines.length ? line : null
  const source = selected ? lines.join('\n') : text
  const paint = useCodeInk(source, fileLanguage(path))
  const start = selected && selected > 1 ? lines.slice(0, selected - 1).join('\n').length + 1 : 0
  const end = start + (selected ? lines[selected - 1].length : 0)
  useLayoutEffect(() => {
    active.current?.scrollIntoView?.({ block: 'center' })
  }, [selected])
  return (
    <pre className="preview-code">
      <span aria-hidden="true">{lines.map((_, i) => i + 1).join('\n')}</span>
      <code>
        {selected ? (
          <>
            {paint(0, start)}
            <mark ref={active}>{end > start ? paint(start, end) : ' '}</mark>
            {paint(end)}
          </>
        ) : (
          paint()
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
  onFiles,
  hidden = false
}: {
  api: AgyApi
  sessionId: string
  target: FileTarget
  narrow: boolean
  onClose: () => void
  onFiles: () => void
  hidden?: boolean
}): React.JSX.Element {
  const { t, lang } = useI18n()
  const [result, setResult] = useState<FilePreview | null>(null)
  const documentFailed = useCallback(
    (reason: 'tooLarge' | 'documentFailed' = 'documentFailed') =>
      setResult({ kind: 'error', reason }),
    []
  )
  const [expanded, setExpanded] = useState(false)
  const [source, setSource] = useState(!!target.line)
  const close = useRef<HTMLButtonElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const { path, line } = target
  const savedScrollTop = useRef(getPreviewScroll(sessionId, path))
  const [editing, edit] = useState(() => drafts.has(draftKey(sessionId, path)))
  const open = useContext(FilePreviewContext)
  const paths = usePathMenu(api, sessionId)
  const parent = result?.kind === 'directory' ? result.parent : target.parent
  const exploreLabel = t(result?.kind === 'directory' ? 'openInExplorer' : 'revealInFolder')
  const name = folderName(path)
  useLayoutEffect(() => {
    if (!hidden && bodyRef.current) bodyRef.current.scrollTop = savedScrollTop.current
  }, [hidden, sessionId, path])
  useEffect(() => {
    if (!hidden && !document.activeElement?.matches('.tools-tab [role="tab"]:focus-visible'))
      close.current?.focus()
  }, [hidden, path])
  useEffect(() => {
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
    if (hidden) return
    const escape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
      event.preventDefault()
      if (expanded && !narrow) setExpanded(false)
      else onClose()
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [hidden, expanded, narrow, onClose])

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
    if (result.kind === 'directory') {
      if (!result.entries.length) return <p role="status">{t('previewFolderEmpty')}</p>
      return (
        <ul className="preview-directory">
          {result.entries.map((entry) => (
            <li key={entry.path}>
              <button
                type="button"
                title={entry.path}
                data-local-path={entry.path}
                onClick={(e) => open({ path: entry.path, parent: result.path }, e.currentTarget)}
              >
                <Icon name={entry.kind === 'directory' ? 'folder' : 'file'} size={16} />
                <span>{folderName(entry.path)}</span>
                {entry.kind === 'directory' && <Icon name="chevronRight" size={15} />}
              </button>
            </li>
          ))}
        </ul>
      )
    }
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
    if (result.kind === 'text' && /\.html?$/i.test(path))
      return (
        <>
          <SkillWidget key={sessionId + path} api={api} sessionId={sessionId} path={path} />
          <Source text={result.text} line={line} path={path} />
        </>
      )
    return <Source text={result.text} line={line} path={path} />
  }
  return (
    <aside
      className={'file-preview' + (expanded || narrow ? ' full' : '')}
      hidden={hidden}
      aria-label={t('filePreview')}
      onContextMenu={(e) => paths.context(e, path)}
    >
      {paths.popup}
      <div className="preview-head">
        <Icon name={result?.kind === 'directory' ? 'folder' : 'file'} />
        <strong className="file-name" title={path}>
          {name}
        </strong>
        <button
          type="button"
          className="icon-button"
          aria-label={exploreLabel}
          title={exploreLabel}
          onClick={() => paths.explore(path)}
        >
          <Icon name="folder" />
        </button>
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
        {parent && (
          <button
            type="button"
            className="icon-button"
            aria-label={t('previewParent')}
            title={t('previewParent')}
            onClick={(e) => open({ path: parent }, e.currentTarget)}
          >
            <Icon name="arrowUp" size={16} />
          </button>
        )}
        <span title={path}>{path}</span>
        {!editing && (result?.kind === 'text' || result?.kind === 'markdown') && (
          <button onClick={() => edit(true)}>{lang === 'zh' ? '编辑' : 'Edit'}</button>
        )}
        {!editing && result?.kind === 'markdown' && (
          <button type="button" onClick={() => setSource(!source)}>
            {t(source ? 'previewRender' : 'previewSource')}
          </button>
        )}
      </div>
      {editing ? (
        <TextEditor
          api={api}
          id={sessionId}
          path={path}
          onPreview={() => {
            edit(false)
            void api
              .previewFile(sessionId, path)
              .then(setResult, () => setResult({ kind: 'error', reason: 'unavailable' }))
          }}
        />
      ) : (
        <div
          className="preview-body"
          key={String(source)}
          ref={bodyRef}
          tabIndex={0}
          onScroll={(e) => {
            savedScrollTop.current = e.currentTarget.scrollTop
            setPreviewScroll(sessionId, path, e.currentTarget.scrollTop)
          }}
        >
          {content()}
        </div>
      )}
    </aside>
  )
}
