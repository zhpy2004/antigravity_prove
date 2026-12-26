import type { ToolItem, TranscriptItem } from './types'

/**
 * Context-window breakdown for the rail card. Exact values: `size` and `used` (agy's
 * usage_update) and therefore `unused`. Estimated values: how `used` splits across the
 * conversation, computed only from the transcript held in app memory (never agy's brain/).
 */
export type ContextPart = 'user' | 'agent' | 'tools' | 'host' | 'system' | 'used' | 'unused'
export interface ContextBreakdown {
  size: number
  used: number
  /** false = no conversation content, so only `used` + `unused` are known. */
  estimated: boolean
  parts: { part: ContextPart; tokens: number; pct: number }[]
}

const HOST_PREFIX = 'mcp_agyhost_'

/** Rounded context-window utilization percentage, or null when total size is unavailable. */
export function contextPercent(usage: { used: number; size: number } | null): number | null {
  return usage && usage.size > 0 ? Math.round((usage.used / usage.size) * 100) : null
}

/** ceil(ASCII chars / 4 + non-ASCII chars / 1.5) */
export function estimateTokens(text: string): number {
  let ascii = 0
  let other = 0
  for (const ch of text) {
    if (ch.charCodeAt(0) < 128) ascii++
    else other++
  }
  return Math.ceil(ascii / 4 + other / 1.5)
}

/** Integers proportional to `weights` that sum exactly to `total` (largest remainder). */
function apportion(weights: number[], total: number): number[] {
  const sum = weights.reduce((a, b) => a + b, 0)
  if (sum <= 0 || total <= 0) return weights.map(() => 0)
  const exact = weights.map((w) => (w / sum) * total)
  const out = exact.map(Math.floor)
  let left = total - out.reduce((a, b) => a + b, 0)
  const order = exact
    .map((e, i) => ({ i, r: e - Math.floor(e) }))
    .sort((a, b) => b.r - a.r || a.i - b.i)
  for (let k = 0; left > 0 && k < order.length; k++, left--) out[order[k].i]++
  return out
}

function isHostTool(item: ToolItem): boolean {
  if (item.name.startsWith(HOST_PREFIX)) return true
  if (item.name !== 'call_mcp_tool') return item.desktopTool === true
  // Wrapped calls also cover host tools without a dedicated desktop card.
  if (item.rawInput && typeof item.rawInput === 'object') {
    for (const [key, value] of Object.entries(item.rawInput)) {
      if (/^(mcp_?)?server(_?(name|id))?$/i.test(key) && typeof value === 'string') {
        return value.trim() === 'agyhost'
      }
    }
  }
  return item.desktopTool === true
}

function toolTokens(item: ToolItem): number {
  // ACP diffs are UI previews of whole files. Count edits through the call and result only.
  let n = estimateTokens(item.title ?? '')
  if (item.rawInput !== undefined) n += estimateTokens(JSON.stringify(item.rawInput) ?? '')
  if (item.output) n += estimateTokens(item.output)
  return n
}

function askTokens(item: Extract<TranscriptItem, { type: 'ask' }>): number {
  let n = 0
  for (const q of item.questions) {
    n += estimateTokens(q.question) + estimateTokens(q.header ?? '')
    for (const o of q.options ?? [])
      n += estimateTokens(o.label) + estimateTokens(o.description ?? '')
  }
  if (item.answers && item.answers !== 'cancelled') {
    for (const v of Object.values(item.answers)) {
      n += estimateTokens(Array.isArray(v) ? v.join(' ') : v)
    }
  }
  return n
}

/** Test hook: how many items were actually scanned (cache misses). */
export const estimateStats = { itemScans: 0 }

type ItemCost = { part: 'user' | 'agent' | 'tools' | 'host'; tokens: number } | null
/**
 * Per-item cache. Valid because transcript items are immutable: src/shared/transcript.ts only
 * ever replaces an item with a fresh object ({ ...last, text }, map(... next ...)), never
 * mutates one in place, so an unchanged item keeps its identity and its cached cost.
 */
const itemCache = new WeakMap<TranscriptItem, ItemCost>()

function itemEstimate(it: TranscriptItem): ItemCost {
  if (itemCache.has(it)) return itemCache.get(it) ?? null
  estimateStats.itemScans++
  let c: ItemCost = null
  if (it.type === 'user') {
    let n = estimateTokens(it.text)
    for (const a of it.attachments ?? []) n += estimateTokens(a.name)
    c = { part: 'user', tokens: n }
  } else if (it.type === 'agent') c = { part: 'agent', tokens: estimateTokens(it.text) }
  else if (it.type === 'tool')
    c = { part: isHostTool(it) ? 'host' : 'tools', tokens: toolTokens(it) }
  else if (it.type === 'ask') c = { part: 'host', tokens: askTokens(it) }
  itemCache.set(it, c)
  return c
}

export function contextBreakdown(
  items: TranscriptItem[],
  usage: { used: number; size: number }
): ContextBreakdown {
  const size = Math.max(0, usage.size)
  const used = Math.max(0, usage.used)
  let user = 0
  let agent = 0
  let tools = 0
  let host = 0
  for (const it of items) {
    const c = itemEstimate(it)
    if (!c) continue
    if (c.part === 'user') user += c.tokens
    else if (c.part === 'agent') agent += c.tokens
    else if (c.part === 'tools') tools += c.tokens
    else host += c.tokens
  }
  const unused = Math.max(0, size - used)
  const withPct = (list: { part: ContextPart; tokens: number }[]): ContextBreakdown['parts'] => {
    const pcts =
      size > 0
        ? apportion(
            list.map((p) => p.tokens),
            100
          )
        : list.map(() => 0)
    return list.map((p, i) => ({ ...p, pct: pcts[i] }))
  }

  const estimate = user + agent + tools + host
  if (estimate === 0) {
    return {
      size,
      used,
      estimated: false,
      parts: withPct([
        { part: 'used', tokens: used },
        { part: 'unused', tokens: unused }
      ])
    }
  }
  let known = [user, agent, tools, host]
  let system = used - estimate
  if (estimate > used) {
    known = apportion(known, used)
    system = 0
  }
  return {
    size,
    used,
    estimated: true,
    parts: withPct([
      { part: 'user', tokens: known[0] },
      { part: 'agent', tokens: known[1] },
      { part: 'tools', tokens: known[2] },
      { part: 'host', tokens: known[3] },
      { part: 'system', tokens: system },
      { part: 'unused', tokens: unused }
    ])
  }
}
