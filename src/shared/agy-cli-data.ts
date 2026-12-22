/**
 * Results of agy's read-only commands, including slash queries (`agy -p "/<cmd>" --output-format json`), which
 * answer without an agent turn and without spending quota. Shapes follow the real samples in
 * test/fixtures/agy-cli/. They are agy's output format, not a protocol: MCP and plugin inventories are
 * sanitized in the main process and never include raw text.
 */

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
