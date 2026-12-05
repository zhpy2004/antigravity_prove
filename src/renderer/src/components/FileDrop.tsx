import { createPortal } from 'react-dom'
import { useI18n } from '../i18n'

/** The "drop to add" veil, drawn over `zone` while files are dragged over it. */
export function DropVeil({ zone }: { zone: HTMLElement | null }): React.JSX.Element | null {
  const { t } = useI18n()
  if (!zone) return null
  return createPortal(
    <div className="drop-veil">
      <div className="drop-veil-text">
        <strong>{t('dropVeil')}</strong>
        <span>{t('dropVeilHint')}</span>
      </div>
    </div>,
    zone
  )
}
