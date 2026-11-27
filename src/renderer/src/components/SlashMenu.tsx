import { useI18n } from '../i18n'
import type { SlashCommand } from '../slash'

/** agy's own label on commands that run several agents at once. */
const HEAVY = /quota heavy/i

/** The list shown above a text box while typing "/…". Keys are handled by the text box. */
export function SlashMenu({
  items,
  index,
  onPick
}: {
  items: SlashCommand[]
  index: number
  onPick: (i: number) => void
}): React.JSX.Element {
  const { t } = useI18n()
  return (
    <div className="menu slash-menu" role="listbox" aria-label={t('commands')}>
      {items.map((c, i) => (
        <div
          key={c.name}
          role="option"
          aria-selected={i === index}
          className={`slash-item${i === index ? ' on' : ''}`}
          // mousedown, so the text box keeps focus
          onMouseDown={(e) => {
            e.preventDefault()
            onPick(i)
          }}
        >
          <span className="cmd-name">/{c.name}</span>
          {HEAVY.test(c.description) && <span className="cmd-heavy">{t('quotaHeavy')}</span>}
          <span className="cmd-desc">{c.description}</span>
        </div>
      ))}
    </div>
  )
}
