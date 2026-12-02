import type { HeatCell, RangeDays, UsageStats } from '../../../shared/usage-stats'
import { useI18n } from '../i18n'

const CELL = 11
const GAP = 3
const STEP = CELL + GAP

/** Contribution-style grid: one column per week (Monday first), one cell per day. */
export function Heatmap({
  heat,
  label
}: {
  heat: UsageStats['heat']
  label: string
}): React.JSX.Element {
  const { t } = useI18n()
  const width = heat.length * STEP - GAP
  const height = 7 * STEP - GAP
  return (
    <svg
      className="heatmap"
      role="img"
      aria-label={label}
      viewBox={`0 0 ${Math.max(width, CELL)} ${height}`}
      width={Math.max(width, CELL)}
      height={height}
    >
      {heat.map((col, x) =>
        col.map((cell: HeatCell | null, y) =>
          cell ? (
            <rect
              key={cell.day}
              x={x * STEP}
              y={y * STEP}
              width={CELL}
              height={CELL}
              rx={3}
              data-level={cell.level}
            >
              <title>{t('heatCellTitle', { day: cell.day, turns: cell.turns })}</title>
            </rect>
          ) : null
        )
      )}
    </svg>
  )
}

const RANGES: { value: RangeDays; key: 'range7' | 'range30' | 'rangeAll' }[] = [
  { value: 7, key: 'range7' },
  { value: 30, key: 'range30' },
  { value: 365, key: 'rangeAll' }
]

/** 7 days / 30 days / all: a three-way toggle of pressed buttons. */
export function RangeToggle({
  value,
  onChange
}: {
  value: RangeDays
  onChange: (r: RangeDays) => void
}): React.JSX.Element {
  const { t } = useI18n()
  return (
    <div className="range-toggle" role="group" aria-label={t('usageRange')}>
      {RANGES.map((r) => (
        <button
          type="button"
          key={r.value}
          aria-pressed={value === r.value}
          onClick={() => onChange(r.value)}
        >
          {t(r.key)}
        </button>
      ))}
    </div>
  )
}
