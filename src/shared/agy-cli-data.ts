/**
 * Results of agy's read-only commands, including slash queries (`agy -p "/<cmd>" --output-format json`), which
 * answer without an agent turn and without spending quota. Shapes follow the real samples in
 * test/fixtures/agy-cli/. They are agy's output format, not a protocol: MCP and plugin inventories are
 * sanitized in the main process and never include raw text.
 */

export const SAFE_PLUGIN_NAME = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/

export type AgyCliCommand =
  'usage' | 'credits' | 'config' | 'permissions' | 'hooks' | 'skills' | 'mcp' | 'plugins'

export type AgyCliFailure = 'logged-out' | 'no-account-quota' | 'timeout' | 'failed' | 'unparsed'

export type AgyCliResult =
  | { ok: true; command: AgyCliCommand; data: unknown; text: string; fetchedAt: number }
  | { ok: false; command: AgyCliCommand; reason: AgyCliFailure; text: string; fetchedAt: number }

export interface UsageBucket {
  id: string
  name: string
  window: string
  /** 0..1 */
  remaining: number
  /** ISO time; null while the window has not started (agy reports 1970-01-01). */
  resetAt: string | null
  description?: string
}
export interface UsageGroup {
  name: string
  models: string[]
  description?: string
  buckets: UsageBucket[]
}

const isObj = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x)
const str = (x: unknown): string | undefined => (typeof x === 'string' ? x : undefined)

const MODELS_PREFIX = /models within this group:\s*/i

export function parseUsage(data: unknown): { description?: string; groups: UsageGroup[] } | null {
  if (!isObj(data) || !Array.isArray(data.groups)) return null
  const groups: UsageGroup[] = []
  for (const g of data.groups) {
    if (!isObj(g) || !str(g.name) || !Array.isArray(g.buckets)) return null
    const description = str(g.description)
    const listed = description?.split(MODELS_PREFIX)[1]
    const buckets: UsageBucket[] = []
    for (const b of g.buckets) {
      if (!isObj(b) || typeof b.remaining_fraction !== 'number') return null
      const reset = str(b.reset_time)
      buckets.push({
        id: str(b.id) ?? '',
        name: str(b.name) ?? '',
        window: str(b.window) ?? '',
        remaining: b.remaining_fraction,
        resetAt: reset && !reset.startsWith('1970-') ? reset : null,
        ...(str(b.description) ? { description: str(b.description) } : {})
      })
    }
    groups.push({
      name: g.name as string,
      models: listed
        ? listed
            .split(',')
            .map((m) => m.trim())
            .filter(Boolean)
        : [],
      ...(description ? { description } : {}),
      buckets
    })
  }
  return { ...(str(data.description) ? { description: str(data.description) } : {}), groups }
}

export function parseCredits(data: unknown): { remaining: number; upgradeUri?: string } | null {
  if (!isObj(data) || typeof data.remaining_credits !== 'number') return null
  const uri = str(data.upgrade_uri)
  return { remaining: data.remaining_credits, ...(uri ? { upgradeUri: uri } : {}) }
}

export function parseConfig(data: unknown): Record<string, unknown> | null {
  return isObj(data) && isObj(data.config) ? data.config : null
}

export interface SkillInfo {
  name: string
  description: string
  path?: string
  builtin?: boolean
  modelInvocable?: boolean
}
export interface McpInfo {
  name: string
  type: string
  enabled: boolean
}
export interface AgyPluginInfo {
  source?: string
  skills?: string[]
  mcpServers?: string[]
  hooks?: string[]
  agents?: string[]
  rules?: string[]
  name: string
  enabled: boolean
  version?: string
  description?: string
  needsReview?: boolean
}

/** Prefer structured records. Text records can have either one or two newlines between them. */
export function parseSkills(text: string, data?: unknown): SkillInfo[] {
  if (
    isObj(data) &&
    Array.isArray(data.skills) &&
    data.skills.every((s) => isObj(s) && str(s.name)?.trim())
  ) {
    return data.skills.map((s) => ({
      name: s.name,
      description: str(s.description)?.trim() ?? '',
      path: str(s.path),
      builtin: typeof s.builtin === 'boolean' ? s.builtin : undefined,
      modelInvocable: typeof s.model_invocable === 'boolean' ? s.model_invocable : undefined
    }))
  }
  return text
    .replace(/\r\n/g, '\n')
    .split(/\n(?=\S+\t)/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => {
      const tab = block.indexOf('\t')
      return tab < 0
        ? { name: block, description: '' }
        : { name: block.slice(0, tab).trim(), description: block.slice(tab + 1).trim() }
    })
}

/** Parentheses can identify a model (Orchestrator (Neon)) or an optional effort level. */
export function groupForModel(
  groups: UsageGroup[],
  modelName: string | undefined
): UsageGroup | undefined {
  if (!modelName) return undefined
  const name = modelName.trim().toLowerCase()
  const find = (want: string): UsageGroup | undefined =>
    groups.find((g) => g.models.some((m) => m.toLowerCase() === want))
  const exact = find(name)
  if (exact || !name.endsWith(')')) return exact
  return find(name.replace(/\s*\([^)]*\)$/, ''))
}

/** "Resets in 147h10m53s" (in agy's quota error) → absolute epoch ms. */
export function parseResetIn(message: string, now: number): number | null {
  const m = /resets in\s+(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?/i.exec(message)
  if (!m || (!m[1] && !m[2] && !m[3])) return null
  const secs = Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0)
  return now + secs * 1000
}

/** A group's tightest bucket: its remaining share, and when that bucket resets. */
export function groupStatus(group: UsageGroup): { remaining: number; resetAt: string | null } {
  let tight: UsageBucket | undefined
  for (const b of group.buckets) if (!tight || b.remaining < tight.remaining) tight = b
  return { remaining: tight?.remaining ?? 1, resetAt: tight?.resetAt ?? null }
}

export interface AcpUsageBucket {
  name: string
  remainingPct: number
  resetAtMs: number | null
}
export interface AcpUsageGroup {
  name: string
  buckets: AcpUsageBucket[]
}

const QUOTA_HEADING = /^###\s+Quota\s*$/i
const NEXT_HEADING = /^#{2,3}\s+/
const GROUP_LINE = /^[-*]\s+\*\*(.+?)\*\*\s*$/
const BUCKET_LINE = /^(?: {2,}|\t+)[-*]\s+(.+)$/
const PCT_BUCKET = /^([^:]+):\s*(\d{1,3})%(?:\s*\(\s*resets\s+([^)]+?)\s*\))?\s*$/i
const ABS_RESET =
  /^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})(?::(\d{2}))?(?:\s+([A-Za-z0-9:+-]+))?$/
const NUMERIC_OFFSET = /^([+-])(\d{2}):?(\d{2})$/
const EXPLICIT_TZ_OFFSET = /^(?:UTC|GMT)([+-])(\d{1,2})(?::?(\d{2}))?$/i
const REL_RESET = /^in\s+(?:(\d+)d\s*)?(?:(\d+)h\s*)?(?:(\d+)m\s*)?(?:(\d+)s)?$/i
const RESET_PRESERVE_WINDOW_MS = 90_000

function isValidWallDate(
  y: number,
  m: number,
  d: number,
  hh: number,
  mm: number,
  ss: number
): boolean {
  if (m < 1 || m > 12 || d < 1 || d > 31 || hh > 23 || mm > 59 || ss > 59) return false
  const check = new Date(Date.UTC(y, m - 1, d, hh, mm, ss))
  return (
    check.getUTCFullYear() === y &&
    check.getUTCMonth() === m - 1 &&
    check.getUTCDate() === d &&
    check.getUTCHours() === hh &&
    check.getUTCMinutes() === mm &&
    check.getUTCSeconds() === ss
  )
}

function parseAcpResetTime(raw: string, nowMs: number): number | null {
  const s = raw.trim()
  const rel = REL_RESET.exec(s)
  if (rel && (rel[1] || rel[2] || rel[3] || rel[4])) {
    const secs =
      Number(rel[1] ?? 0) * 86_400 +
      Number(rel[2] ?? 0) * 3_600 +
      Number(rel[3] ?? 0) * 60 +
      Number(rel[4] ?? 0)
    return nowMs + secs * 1_000
  }
  const abs = ABS_RESET.exec(s)
  if (!abs) return null
  const [y, m, d, hh, mm, ss] = [
    Number(abs[1]),
    Number(abs[2]),
    Number(abs[3]),
    Number(abs[4]),
    Number(abs[5]),
    Number(abs[6] ?? 0)
  ]
  if (!isValidWallDate(y, m, d, hh, mm, ss)) return null
  const tz = abs[7]
  if (tz) {
    const upper = tz.toUpperCase()
    if (upper === 'Z' || upper === 'UTC' || upper === 'GMT') {
      return Date.UTC(y, m - 1, d, hh, mm, ss)
    }
    const namedOff = EXPLICIT_TZ_OFFSET.exec(tz)
    if (namedOff) {
      const offH = Number(namedOff[2])
      const offM = Number(namedOff[3] ?? 0)
      if (offH > 23 || offM > 59) return null
      const sign = namedOff[1] === '+' ? 1 : -1
      return Date.UTC(y, m - 1, d, hh, mm, ss) - sign * (offH * 60 + offM) * 60_000
    }
    const off = NUMERIC_OFFSET.exec(tz)
    if (off) {
      const offH = Number(off[2])
      const offM = Number(off[3])
      if (offH > 23 || offM > 59) return null
      const sign = off[1] === '+' ? 1 : -1
      return Date.UTC(y, m - 1, d, hh, mm, ss) - sign * (offH * 60 + offM) * 60_000
    }
  }
  // Ambiguous timezone abbreviations (e.g. CST, PST) or omitted suffix use local wall-clock time.
  return new Date(y, m - 1, d, hh, mm, ss).getTime()
}

/**
 * Parses only the `### Quota` Markdown section returned by ACP `/usage`.
 * Returns null when the section is missing, empty, or contains non-percentage/unavailable rows.
 */
export function parseAcpUsageMarkdown(text: string, nowMs: number): AcpUsageGroup[] | null {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const start = lines.findIndex((line) => QUOTA_HEADING.test(line.trim()))
  if (start < 0) return null
  const groups: AcpUsageGroup[] = []
  let current: AcpUsageGroup | null = null
  for (let i = start + 1; i < lines.length; i++) {
    const raw = lines[i]
    const trimmed = raw.trim()
    if (!trimmed) continue
    if (NEXT_HEADING.test(trimmed)) break
    const bucketMatch = BUCKET_LINE.exec(raw)
    if (bucketMatch) {
      if (!current) return null
      const parsed = PCT_BUCKET.exec(bucketMatch[1].trim())
      if (!parsed) return null
      const pct = Number(parsed[2])
      if (!Number.isInteger(pct) || pct < 0 || pct > 100) return null
      let resetAtMs: number | null = null
      if (parsed[3] !== undefined) {
        resetAtMs = parseAcpResetTime(parsed[3], nowMs)
        if (resetAtMs === null) return null
      }
      current.buckets.push({ name: parsed[1].trim(), remainingPct: pct, resetAtMs })
      continue
    }
    const groupMatch = GROUP_LINE.exec(trimmed)
    if (groupMatch) {
      current = { name: groupMatch[1].trim(), buckets: [] }
      groups.push(current)
      continue
    }
    return null
  }
  if (!groups.length || groups.some((g) => g.buckets.length === 0)) return null
  return groups
}

function windowKeyword(name: string): string | null {
  const lower = name.toLowerCase()
  if (/\b(?:five[\s-]hour|5[\s-]?h(?:our)?)\b/.test(lower)) return '5h'
  if (/\bweek(?:ly)?\b/.test(lower)) return 'weekly'
  if (/\bdaily\b|\bday\b/.test(lower)) return 'daily'
  return null
}

function findMatchingBucket(
  buckets: Record<string, unknown>[],
  parsedName: string
): Record<string, unknown> | undefined {
  const want = parsedName.trim().toLowerCase()
  const byName = buckets.find((b) => str(b.name)?.trim().toLowerCase() === want)
  if (byName) return byName
  const byId = buckets.find((b) => str(b.id)?.trim().toLowerCase() === want)
  if (byId) return byId
  const kw = windowKeyword(want)
  if (!kw) return undefined
  const matches = buckets.filter((b) => str(b.window)?.trim().toLowerCase() === kw)
  return matches.length === 1 ? matches[0] : undefined
}

export type MergeAcpQuotaResult =
  { ok: true; data: unknown; text: string } | { ok: false; reason: 'unparsed' | 'unseen-group' }

/**
 * Merges live percentages and reset times from ACP `/usage` Markdown into the cached structured
 * JSON CLI payload without mutating `base`. Rejects unseen groups or buckets so callers fall back
 * to structured JSON CLI.
 */
export function mergeAcpQuotaIntoUsage(
  base: unknown,
  markdown: string,
  fetchedAt: number
): MergeAcpQuotaResult {
  if (!isObj(base) || !Array.isArray(base.groups) || !parseUsage(base)) {
    return { ok: false, reason: 'unseen-group' }
  }
  const parsed = parseAcpUsageMarkdown(markdown, fetchedAt)
  if (!parsed) return { ok: false, reason: 'unparsed' }

  const nextGroups: (Record<string, unknown> & { buckets: Record<string, unknown>[] })[] =
    base.groups.map((g) => {
      const groupObj = g as Record<string, unknown>
      return {
        ...groupObj,
        buckets: (groupObj.buckets as Record<string, unknown>[]).map((b) => ({ ...b }))
      }
    })

  const seenGroups = new Set<Record<string, unknown>>()
  for (const pg of parsed) {
    const targetGroup = nextGroups.find(
      (g) => str(g.name)?.trim().toLowerCase() === pg.name.toLowerCase()
    )
    if (!targetGroup) return { ok: false, reason: 'unseen-group' }
    seenGroups.add(targetGroup)
    for (const pb of pg.buckets) {
      const targetBucket = findMatchingBucket(targetGroup.buckets, pb.name)
      if (!targetBucket) return { ok: false, reason: 'unseen-group' }
      targetBucket.remaining_fraction = pb.remainingPct / 100
      if (pb.resetAtMs !== null) {
        const baseReset = str(targetBucket.reset_time)
        const baseMs = baseReset && !baseReset.startsWith('1970-') ? Date.parse(baseReset) : NaN
        if (
          Number.isFinite(baseMs) &&
          Math.abs(baseMs - pb.resetAtMs) <= RESET_PRESERVE_WINDOW_MS
        ) {
          targetBucket.reset_time = baseReset
        } else {
          targetBucket.reset_time = new Date(pb.resetAtMs).toISOString()
        }
      } else if (pb.remainingPct === 100) {
        delete targetBucket.reset_time
      }
    }
  }
  if (seenGroups.size !== nextGroups.length) return { ok: false, reason: 'unseen-group' }

  const textLines: string[] = []
  for (const g of nextGroups) {
    const gName = str(g.name) ?? ''
    for (const b of g.buckets) {
      const bName = str(b.name) ?? ''
      const frac = typeof b.remaining_fraction === 'number' ? b.remaining_fraction : 0
      const pct = Math.round(frac * 100)
      const reset = str(b.reset_time)
      textLines.push(`${gName}\t${bName}\t${pct}%\t${reset ?? '1970-01-01T00:00:00Z'}`)
    }
  }
  return {
    ok: true,
    data: { ...base, groups: nextGroups },
    text: textLines.length ? textLines.join('\n') + '\n' : ''
  }
}
