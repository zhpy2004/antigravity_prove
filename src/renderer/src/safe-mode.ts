import { FULL_ACCESS } from '../../shared/full-access'

export const SAFE_MODE_CYCLE: readonly string[] = ['default', 'accept-edits', 'auto', 'plan']

/**
 * Returns the next safe permission mode in the cycle (`default` → `accept-edits` → `auto` →
 * `plan`), skipping unavailable modes and never returning `full-access`.
 */
export function nextSafeMode(
  options: readonly { value: string }[],
  current: string
): string | null {
  const present = new Set(options.map((o) => o.value))
  const safe = SAFE_MODE_CYCLE.filter((value) => value !== FULL_ACCESS && present.has(value))
  if (safe.length < 2) return null
  const idx = safe.indexOf(current)
  return idx < 0 ? safe[0] : safe[(idx + 1) % safe.length]
}
