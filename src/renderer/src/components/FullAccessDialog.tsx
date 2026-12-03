import { useEffect, useId, useRef, useState } from 'react'
import { useI18n } from '../i18n'

/** The one-time warning before full access is turned on. Esc and Cancel do nothing. */
export function FullAccessDialog({
  onConfirm,
  onCancel
}: {
  onConfirm: (dontAskAgain: boolean) => void
  onCancel: () => void
}): React.JSX.Element {
  const { t } = useI18n()
  const titleId = useId()
  const cancelRef = useRef<HTMLButtonElement>(null)
  const [dontAsk, setDontAsk] = useState(false)
  useEffect(() => cancelRef.current?.focus(), [])
  return (
    <div className="dialog-backdrop">
      <div
        className="dialog full-access-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            onCancel()
          }
        }}
      >
        <h2 id={titleId} className="danger-text">
          {t('fullAccessTitle')}
        </h2>
        <p>{t('fullAccessIntro')}</p>
        <ul>
          <li>{t('fullAccessItemFiles')}</li>
          <li>{t('fullAccessItemCommands')}</li>
          <li>{t('fullAccessItemHost')}</li>
        </ul>
        <p className="full-access-advice">{t('fullAccessAdvice')}</p>
        <label className="full-access-ack">
          <input type="checkbox" checked={dontAsk} onChange={(e) => setDontAsk(e.target.checked)} />
          {t('fullAccessDontAsk')}
        </label>
        <div className="card-actions">
          <button type="button" className="btn" ref={cancelRef} onClick={onCancel}>
            {t('cancel')}
          </button>
          <button
            type="button"
            className="btn primary danger-fill"
            onClick={() => onConfirm(dontAsk)}
          >
            {t('fullAccessConfirm')}
          </button>
        </div>
      </div>
    </div>
  )
}
