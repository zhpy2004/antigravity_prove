import { parseUsage } from './agy-cli-data'

/** One reading of agy's `/usage`: every quota window's remaining share at a moment. */
export interface UsageSnapshot {
  at: number
  buckets: { group: string; window: string; remaining: number }[]
}

/** null when `/usage` data doesn't parse or has no window at all. */
export function snapshotFromUsage(data: unknown, at: number): UsageSnapshot | null {
  const usage = parseUsage(data)
  if (!usage) return null
  const buckets = usage.groups.flatMap((g) =>
    g.buckets.map((b) => ({ group: g.name, window: b.window, remaining: b.remaining }))
  )
  return buckets.length ? { at, buckets } : null
}

/** One line per window of a group, points oldest first. */
export function trendSeries(
  snaps: UsageSnapshot[],
  group: string
): { label: string; points: { at: number; remaining: number }[] }[] {
  const lines = new Map<string, { at: number; remaining: number }[]>()
  for (const s of [...snaps].sort((a, b) => a.at - b.at))
    for (const b of s.buckets) {
      if (b.group !== group) continue
      const pts = lines.get(b.window) ?? []
      pts.push({ at: s.at, remaining: b.remaining })
      lines.set(b.window, pts)
    }
  return [...lines].map(([label, points]) => ({ label, points }))
}
