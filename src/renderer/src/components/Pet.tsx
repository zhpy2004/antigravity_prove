import { petPixels, type PetCoat, type PetMood } from '../pet'
import { useI18n } from '../i18n'
import type { MessageKey } from '../i18n'

const BUBBLE: Partial<Record<PetMood, MessageKey>> = {
  work: 'petWork',
  wait: 'petWait',
  error: 'petError',
  done: 'petDone'
}

/** The desk pet: a pixel kitten above the composer's top edge. Purely decorative. */
export function Pet({ mood, coat }: { mood: PetMood; coat: PetCoat }): React.JSX.Element {
  const { t } = useI18n()
  const bubble = BUBBLE[mood]
  const pixels = petPixels(mood)
  return (
    <div className={`pet pet-${coat} pet-${mood}`} aria-hidden="true" data-mood={mood}>
      {bubble && <span className={`pet-bubble ${mood}`}>{t(bubble)}</span>}
      <svg width="48" height="40" viewBox="0 0 48 40" shapeRendering="crispEdges">
        <g>
          {pixels
            .filter((p) => !p.tail)
            .map((p) => (
              <rect
                key={`${p.x}-${p.y}`}
                className={`px-${p.ch}`}
                x={p.x * 4}
                y={p.y * 4}
                width="4"
                height="4"
              />
            ))}
        </g>
        <g className="pet-tail">
          {pixels
            .filter((p) => p.tail)
            .map((p) => (
              <rect
                key={`${p.x}-${p.y}`}
                className={`px-${p.ch}`}
                x={p.x * 4}
                y={p.y * 4}
                width="4"
                height="4"
              />
            ))}
        </g>
      </svg>
    </div>
  )
}
