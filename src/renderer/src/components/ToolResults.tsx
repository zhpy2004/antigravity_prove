import { memo, useEffect, useRef, useState } from 'react'
import type { ToolImage, ToolItem } from '../../../shared/types'
import { useI18n } from '../i18n'
import { fileLanguage } from '../code-ink-context'
import { CodeInk } from './CodeInk'

function Thumbnail({ image, index }: { image: ToolImage; index: number }): React.JSX.Element {
  const { t } = useI18n()
  const dialog = useRef<HTMLDialogElement>(null)
  const [failed, setFailed] = useState<ToolImage | null>(null)
  const [open, setOpen] = useState(false)
  if (failed === image || !['image/png', 'image/jpeg'].includes(image.mimeType))
    return <span>{t('toolImageError')}</span>
  const src = 'data:' + image.mimeType + ';base64,' + image.data
  const label = t('toolImage', { index })
  return (
    <>
      <button
        type="button"
        className="tool-thumb"
        aria-haspopup="dialog"
        onClick={() => {
          setOpen(true)
          dialog.current?.showModal()
        }}
      >
        <img
          loading="lazy"
          decoding="async"
          src={src}
          alt={label}
          onError={() => setFailed(image)}
        />
      </button>
      <dialog
        className="tool-lightbox"
        ref={dialog}
        aria-label={label}
        onClose={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') e.stopPropagation()
        }}
      >
        <button type="button" className="btn" onClick={() => dialog.current?.close()}>
          {t('previewClose')}
        </button>
        {open && <img src={src} alt={label} />}
      </dialog>
    </>
  )
}

function Output({
  text,
  exitCode,
  language
}: {
  text: string
  exitCode?: number
  language?: string
}): React.JSX.Element {
  const { t } = useI18n()
  const [all, setAll] = useState(false)
  const [copied, setCopied] = useState<'copied' | 'toolCopyError' | null>(null)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(null), 1800)
    return () => clearTimeout(timer)
  }, [copied])
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied('copied')
    } catch {
      setCopied('toolCopyError')
    }
  }
  // Limit both lines and characters: a DOM dump can be a single very long line.
  const preview = text.slice(0, 8192).split('\n', 200).join('\n')
  const long = preview.length < text.length
  return (
    <>
      {long && (
        <div className="tool-output-actions">
          <span>{t('toolLines', { count: 1 + (text.match(/\n/g)?.length ?? 0) })}</span>
          <button type="button" className="btn" aria-expanded={all} onClick={() => setAll(!all)}>
            {t(all ? 'toolHide' : 'toolShow')}
          </button>
          <button type="button" className="btn" aria-live="polite" onClick={copy}>
            {t(copied ?? 'toolCopy')}
          </button>
        </div>
      )}
      <pre className="tool-output">
        {language ? (
          <CodeInk text={all ? text : preview} language={language} />
        ) : all ? (
          text
        ) : (
          preview
        )}
        {long && !all ? '…' : ''}
        {exitCode !== undefined ? '\n[exit ' + exitCode + ']' : ''}
      </pre>
    </>
  )
}

export const ToolResults = memo(function ToolResults({ item }: { item: ToolItem }) {
  const { t } = useI18n()
  return (
    <>
      {!!item.images?.length && (
        <div className="tool-images">
          {item.images.map((image, i) => (
            <Thumbnail key={i} image={image} index={i + 1} />
          ))}
        </div>
      )}
      {item.imagesOmitted && <div className="tool-meta">{t('toolImagesOmitted')}</div>}
      {item.outputTruncated && <div className="tool-meta">{t('toolCut')}</div>}
      {item.output !== undefined && (
        <Output
          text={item.output}
          exitCode={item.exitCode}
          language={
            item.kind === 'read' && item.paths.length === 1
              ? fileLanguage(item.paths[0])
              : undefined
          }
        />
      )}
    </>
  )
})
