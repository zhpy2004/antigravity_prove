import { useEffect, useId, useRef, useState } from 'react'
import type { AgyApi } from '../../../shared/ipc-contract'
import { useI18n } from '../i18n'
import { Icon } from './Icon'

const CHANGELOG_MAX_LINES = 2000

function hasVersionSection(text: string, version: string): boolean {
  const clean = version.trim()
  if (!clean) return true
  const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`^\\s*${escaped}:[ \\t]*\\r?$`, 'm').test(text)
}

/** Accessible dialog showing agy Core's changelog for a newly encountered version. */
export function ChangelogDialog({
  api,
  version,
  trigger,
  fallbackFocus,
  onClose
}: {
  api: AgyApi
  version: string
  trigger: HTMLElement | null
  fallbackFocus?: () => HTMLElement | null
  onClose: () => void
}): React.JSX.Element {
  const { t } = useI18n()
  const titleId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const okRef = useRef<HTMLButtonElement>(null)
  const fallbackRef = useRef(fallbackFocus)
  useEffect(() => {
    fallbackRef.current = fallbackFocus
  })
  const [text, setText] = useState<string | null>(null)

  useEffect(() => {
    okRef.current?.focus()
    let live = true
    api.agyChangelog().then(
      (raw) => {
        if (live) setText(raw.split('\n').slice(0, CHANGELOG_MAX_LINES).join('\n'))
      },
      () => {
        if (live) setText('')
      }
    )
    return () => {
      live = false
      if (trigger?.isConnected) trigger.focus()
      else {
        const target = fallbackRef.current?.()
        if (target?.isConnected) target.focus()
      }
    }
  }, [api, trigger])

  return (
    <div
      className="dialog-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        ref={dialogRef}
        className="dialog changelog-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            onClose()
            return
          }
          if (e.key !== 'Tab' || !dialogRef.current) return
          const buttons = [
            ...dialogRef.current.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')
          ]
          if (!buttons.length) return
          const first = buttons[0]
          const last = buttons[buttons.length - 1]
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault()
            last.focus()
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault()
            first.focus()
          }
        }}
      >
        <div className="changelog-head">
          <h2 id={titleId}>{t('changelogDialogTitle', { version })}</h2>
          <button type="button" className="icon-button" aria-label={t('close')} onClick={onClose}>
            <Icon name="x" size={15} />
          </button>
        </div>
        {text !== null && text.trim().length > 0 && !hasVersionSection(text, version) && (
          <div className="cl-notice" role="status">
            <Icon name="info" size={14} />
            <span>{t('changelogPatchMissing', { version })}</span>
          </div>
        )}
        <pre className="changelog-log">
          {text === null ? t('loading') : text || t('queryFailed')}
        </pre>
        <div className="changelog-foot">
          <button type="button" className="btn primary sm" ref={okRef} onClick={onClose}>
            {t('gotIt')}
          </button>
        </div>
      </div>
    </div>
  )
}
