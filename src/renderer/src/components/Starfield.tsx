import { useMemo } from 'react'
import { makeStars } from '../starfield'

/** A four-point star of radius 1, scaled per star. */
const SPARKLE_PATH = 'M0 -1 L0.18 -0.18 L1 0 L0.18 0.18 L0 1 L-0.18 0.18 L-1 0 L-0.18 -0.18 Z'

/** The static starfield behind the stage. Decorative: hidden from assistive tech, never animated. */
export function Starfield(): React.JSX.Element {
  const stars = useMemo(() => makeStars(20261201), [])
  return (
    <svg className="starfield" aria-hidden="true" focusable="false">
      {stars.map((s, i) =>
        s.sparkle ? (
          <svg key={i} x={`${s.x}%`} y={`${s.y}%`} overflow="visible">
            <path
              d={SPARKLE_PATH}
              transform={`scale(${s.r.toFixed(2)})`}
              fill={s.color}
              opacity={s.opacity.toFixed(2)}
            />
          </svg>
        ) : (
          <circle
            key={i}
            cx={`${s.x.toFixed(2)}%`}
            cy={`${s.y.toFixed(2)}%`}
            r={s.r.toFixed(2)}
            fill={s.color}
            opacity={s.opacity.toFixed(2)}
          />
        )
      )}
    </svg>
  )
}
