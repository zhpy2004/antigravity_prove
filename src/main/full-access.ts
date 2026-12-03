import { FULL_ACCESS } from '../shared/full-access'
import type { ConfigOption } from '../shared/types'

/** The fifth permission mode. agy has no such mode: the host provides it (see below). */
export { FULL_ACCESS }
/** The agy mode a full-access session actually runs in. */
export const FULL_ACCESS_BASE_MODE = 'auto'

/**
 * Full access is host-side: the session stays in agy's `auto` mode while the host answers
 * every permission request with "allow". This adds that mode to the `mode` option list the
 * renderer sees, and makes it the current value while it is on. Safe to apply twice.
 * Without an `auto` mode from agy there is nothing to run on, so the list is left alone.
 */
export function withFullAccess(options: ConfigOption[], on: boolean): ConfigOption[] {
  return options.map((o) => {
    if (o.id !== 'mode' || !o.options.some((x) => x.value === FULL_ACCESS_BASE_MODE)) return o
    return {
      ...o,
      currentValue: on ? FULL_ACCESS : o.currentValue,
      options: [
        ...o.options.filter((x) => x.value !== FULL_ACCESS),
        {
          value: FULL_ACCESS,
          name: 'Full access',
          description: 'Approves every request automatically'
        }
      ]
    }
  })
}
