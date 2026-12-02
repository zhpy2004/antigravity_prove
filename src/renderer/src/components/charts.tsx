import { useId } from 'react'
import type { HeatCell, RangeDays, UsageStats } from '../../../shared/usage-stats'
import { useI18n } from '../i18n'

const CELL = 15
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

const BAR_W = 14
const BAR_GAP = 4
const BAR_H = 80

/** One bar per day, height proportional to turns (busiest day = full height); quota-error days are red. */
export function DailyBars({
  days,
  label
}: {
  days: { day: string; turns: number; quotaError: boolean }[]
  label?: string
}): React.JSX.Element {
  const { t } = useI18n()
  const max = Math.max(1, ...days.map((d) => d.turns))
  const width = Math.max(1, days.length * (BAR_W + BAR_GAP) - BAR_GAP)
  return (
    <svg
      className="daily-bars"
      role="img"
      aria-label={label ?? t('dailyBarsLabel', { n: days.length })}
      viewBox={`0 0 ${width} ${BAR_H}`}
      preserveAspectRatio="none"
    >
      {days.map((d, i) => {
        const h = (d.turns / max) * BAR_H
        return (
          <rect
            key={d.day}
            className={d.quotaError ? 'error' : undefined}
            x={i * (BAR_W + BAR_GAP)}
            y={BAR_H - h}
            width={BAR_W}
            height={h}
          >
            <title>{t('dailyBarTitle', { day: d.day, turns: d.turns })}</title>
          </rect>
        )
      })}
    </svg>
  )
}

const TREND_W = 600
const TREND_H = 140
const PAD = { l: 34, r: 8, t: 8, b: 8 }

/** Remaining quota over time: one line (with a soft fill) per series, y = 0–100% remaining. */
export function TrendChart({
  series,
  from,
  to,
  label
}: {
  series: { label: string; points: { at: number; remaining: number }[] }[]
  from: number
  to: number
  label?: string
}): React.JSX.Element {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '')
  const innerW = TREND_W - PAD.l - PAD.r
  const innerH = TREND_H - PAD.t - PAD.b
  const span = Math.max(1, to - from)
  const x = (at: number): number => PAD.l + Math.min(1, Math.max(0, (at - from) / span)) * innerW
  const y = (r: number): number => PAD.t + (1 - Math.min(1, Math.max(0, r))) * innerH
  return (
    <div className="trend-chart">
      <svg
        className="trend-svg"
        role="img"
        aria-label={label}
        viewBox={`0 0 ${TREND_W} ${TREND_H}`}
        preserveAspectRatio="none"
      >
        <defs>
          {series.map((_, i) => (
            <linearGradient key={i} id={`${uid}g${i}`} x1="0" y1="0" x2="0" y2="1">
              <stop className={`trend-stop s${i % 2}`} offset="0" stopOpacity="0.35" />
              <stop className={`trend-stop s${i % 2}`} offset="1" stopOpacity="0" />
            </linearGradient>
          ))}
        </defs>
        {[0, 0.5, 1].map((g) => (
          <g key={g}>
            <line className="trend-grid" x1={PAD.l} x2={TREND_W - PAD.r} y1={y(g)} y2={y(g)} />
            <text className="trend-axis" x={PAD.l - 6} y={y(g) + 3} textAnchor="end">
              {Math.round(g * 100)}%
            </text>
          </g>
        ))}
        {series.map((s, i) => {
          if (s.points.length === 0) return null
          const pts = s.points.map((p) => `${x(p.at).toFixed(1)},${y(p.remaining).toFixed(1)}`)
          const line = `M${pts.join('L')}`
          const first = x(s.points[0].at).toFixed(1)
          const last = x(s.points[s.points.length - 1].at).toFixed(1)
          const base = y(0).toFixed(1)
          return (
            <g key={s.label}>
              <path
                className="trend-fill"
                d={`${line}L${last},${base}L${first},${base}Z`}
                fill={`url(#${uid}g${i})`}
              />
              <path className={`trend-line s${i % 2}`} d={line} />
            </g>
          )
        })}
      </svg>
      <ul className="trend-legend">
        {series.map((s, i) => (
          <li key={s.label}>
            <span className={`trend-swatch s${i % 2}`} aria-hidden="true" />
            {s.label}
          </li>
        ))}
      </ul>
    </div>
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
