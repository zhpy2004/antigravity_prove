export const RAIL_CARDS_KEY = 'layout.rail.cards'

const RAIL_CARD_KEYS = ['context', 'changes', 'files', 'session'] as const
export type RailCardKey = (typeof RAIL_CARD_KEYS)[number]
export type RailCardStates = Record<RailCardKey, boolean>

function defaultRailCardStates(): RailCardStates {
  return { context: false, changes: false, files: false, session: false }
}

export function readRailCardStates(): RailCardStates {
  const next = defaultRailCardStates()
  try {
    const raw = localStorage.getItem(RAIL_CARDS_KEY)
    if (!raw) return next
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return next
    const proto = Object.getPrototypeOf(parsed)
    if (proto !== Object.prototype && proto !== null) return next
    const record = parsed as Record<string, unknown>
    for (const key of RAIL_CARD_KEYS) {
      if (Object.hasOwn(record, key) && typeof record[key] === 'boolean') {
        next[key] = record[key]
      }
    }
    return next
  } catch {
    return defaultRailCardStates()
  }
}

export function writeRailCardStates(states: RailCardStates): void {
  try {
    localStorage.setItem(RAIL_CARDS_KEY, JSON.stringify(states))
  } catch {
    /* ignore unavailable storage */
  }
}
