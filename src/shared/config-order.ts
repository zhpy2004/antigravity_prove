import type { ConfigOption } from './types'

/** Known config option dimensions with dedicated composer controls, in apply order. */
export const KNOWN_CONFIG_IDS = ['model', 'thought_level', 'mode'] as const
export type KnownConfigId = (typeof KNOWN_CONFIG_IDS)[number]

const KNOWN_SET: ReadonlySet<string> = new Set(KNOWN_CONFIG_IDS)

export const isKnownConfigId = (id: string): id is KnownConfigId => KNOWN_SET.has(id)

export function configOrder(id: string): number {
  const i = (KNOWN_CONFIG_IDS as readonly string[]).indexOf(id)
  return i < 0 ? KNOWN_CONFIG_IDS.length : i
}

/** Deterministic apply order: model, thought_level, mode, then remaining keys lexicographically. */
export function orderedConfigIds(ids: Iterable<string>): string[] {
  return [...ids].sort((a, b) => {
    const diff = configOrder(a) - configOrder(b)
    if (diff !== 0) return diff
    return a < b ? -1 : a > b ? 1 : 0
  })
}

/** Additional selectable dimensions beyond model / thought_level / mode. */
export function extraConfigOptions(options: ConfigOption[]): ConfigOption[] {
  return options.filter((o) => !isKnownConfigId(o.id) && o.options.length > 0)
}
