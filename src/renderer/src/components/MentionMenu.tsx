import { useI18n } from '../i18n'

/** Matching project files shown above a text box while typing "@…". */
export function MentionMenu({
  items,
  index,
  onPick
}: {
  items: string[]
  index: number
  onPick: (i: number) => void
}): React.JSX.Element {
  const { t } = useI18n()
  return (
    <div className="menu slash-menu" role="listbox" aria-label={t('files')}>
      {items.map((f, i) => (
        <div
          key={f}
          role="option"
          aria-selected={i === index}
          className={`slash-item${i === index ? ' on' : ''}`}
          title={f}
          onMouseDown={(e) => {
            e.preventDefault()
            onPick(i)
          }}
        >
          <span className="cmd-name">{f}</span>
        </div>
      ))}
    </div>
  )
}
