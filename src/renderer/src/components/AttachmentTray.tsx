import type { Attachment } from '../../../shared/types'
import { thumbFor } from '../attachments'
import { useI18n } from '../i18n'
import { Icon } from './Icon'

/** Attachment chips: a thumbnail (images added in this window) or a file icon, plus the name. */
export function AttachmentChips({
  items,
  onRemove
}: {
  items: Attachment[]
  /** When given, each chip gets a remove button (the composer tray). */
  onRemove?: (index: number) => void
}): React.JSX.Element | null {
  const { t } = useI18n()
  if (items.length === 0) return null
  return (
    <ul className="attachments" aria-label={t('attachments')}>
      {items.map((a, i) => {
        const thumb = a.kind === 'image' ? thumbFor(a.path) : undefined
        return (
          <li key={`${a.path}-${i}`} className="attachment" data-kind={a.kind} title={a.path}>
            {thumb ? (
              <img src={thumb} alt={a.name} />
            ) : (
              <Icon name={a.kind === 'audio' ? 'audio' : 'file'} size={14} />
            )}
            <span className="attachment-name">{a.name}</span>
            {onRemove && (
              <button
                type="button"
                className="icon-button"
                aria-label={`${t('removeAttachment')}: ${a.name}`}
                onClick={() => onRemove(i)}
              >
                <Icon name="x" size={12} />
              </button>
            )}
          </li>
        )
      })}
    </ul>
  )
}
