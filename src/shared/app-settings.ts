import { parseUsage } from './agy-cli-data'
import { isPluginId } from './plugin-api'
import type { ConfigOption, RuntimeCatalog, SlashCommand, Tier } from './types'

/** Fur of the desk pet kitten. */
export type PetCoat = 'purple' | 'black'
export const PET_COATS: readonly PetCoat[] = ['purple', 'black']

/**
 * The style half of a theme; `theme` is the light/dark half. 'sky' is Starry night (dark) and
 * Dawn (light), 'plain' is Minimal dark and Minimal light.
 */
export type Look = 'sky' | 'plain'
export const LOOKS: readonly Look[] = ['sky', 'plain']

/** The app's own preferences (userData/app-settings.json). Not agy's settings. */
export interface AppSettings {
  lang: 'system' | 'zh' | 'en'
  theme: 'system' | 'light' | 'dark'
  /** Selected defaults for new sessions (mode / model / thought_level and any extra configOptions). */
  newSession: Record<string, string>
  /** System notifications while the window is in the background. */
  notifications: { permission: boolean; ask: boolean; turnEnd: boolean }
  /** Diff pane preferences. */
  diff: {
    layout: 'unified' | 'split'
    hideWhitespace: boolean
    wordHighlight: boolean
    paneWidth: number
  }
  /** Git preferences: the branch-name prefix and where worktrees go. */
  git: {
    branchPrefix: string
    /** null = inside the project, `.agy/worktrees`. */
    worktreeRoot: string | null
    worktreeByRepo: Record<string, { on: boolean; source?: string }>
  }
  /** Closing the window keeps the app (and its sessions) running in the system tray. */
  closeToTray: boolean
  /** Looks: the theme's style, and the desk pet. */
  appearance: { look: Look; pet: boolean; petCoat: PetCoat }
  /** Plugin master switches; a plugin that is not listed is on. */
  plugins: Record<string, { enabled: boolean }>
  /** Last tier agy reported, for the account page before any session is open. */
  lastTier?: Tier & { seenAt: number }
  /** Last slash-command list a session received, for the welcome screen. */
  lastCommands?: SlashCommand[]
  /** Last Runtime Catalog snapshot seen (startup fallback cache). */
  lastCatalog?: RuntimeCatalog
  /** Highest agy Core version already seen/acknowledged for the one-time changelog notice. */
  lastSeenAgyVersion?: string
  /** Last successful Account Quota payload for instant cold-start display. */
  lastQuota?: { data: unknown; text: string; fetchedAt: number }
  /** Reusable hidden zero-MCP ACP utility session ID for fast Account Quota refreshes. */
  quotaProbeSessionId?: string
}

export const DEFAULT_SETTINGS: AppSettings = {
  lang: 'system',
  theme: 'system',
  newSession: {},
  notifications: { permission: true, ask: true, turnEnd: true },
  diff: { layout: 'unified', hideWhitespace: false, wordHighlight: true, paneWidth: 560 },
  git: { branchPrefix: 'agy', worktreeRoot: null, worktreeByRepo: {} },
  closeToTray: true,
  appearance: { look: 'sky', pet: true, petCoat: 'purple' },
  plugins: {}
}

const oneOf = <T extends string>(v: unknown, allowed: readonly T[], dflt: T): T =>
  typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : dflt
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

/** Keeps only non-empty trimmed string keys and values from an untrusted object. */
export function sanitizeNewSession(v: unknown): Record<string, string> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return {}
  const out: Record<string, string> = {}
  for (const [rawKey, rawVal] of Object.entries(v)) {
    const key = rawKey.trim()
    if (!key || UNSAFE_KEYS.has(key) || typeof rawVal !== 'string') continue
    const val = rawVal.trim()
    if (!val) continue
    out[key] = val
  }
  return out
}

/** Any stored value → a valid AppSettings; unknown values fall back per field. */
export function normalizeSettings(raw: unknown): AppSettings {
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>
  const n = (
    typeof r.notifications === 'object' && r.notifications !== null ? r.notifications : {}
  ) as Record<string, unknown>
  const df = (typeof r.diff === 'object' && r.diff !== null ? r.diff : {}) as Record<
    string,
    unknown
  >
  const g = (typeof r.git === 'object' && r.git !== null ? r.git : {}) as Record<string, unknown>
  const byRepo: Record<string, { on: boolean; source?: string }> = {}
  if (typeof g.worktreeByRepo === 'object' && g.worktreeByRepo !== null)
    for (const [k, v] of Object.entries(g.worktreeByRepo)) {
      const e = v as { on?: unknown; source?: unknown } | null
      if (e && typeof e === 'object' && typeof e.on === 'boolean')
        byRepo[k] = {
          on: e.on,
          ...(typeof e.source === 'string' && e.source ? { source: e.source } : {})
        }
    }
  const ap = (
    typeof r.appearance === 'object' && r.appearance !== null ? r.appearance : {}
  ) as Record<string, unknown>
  const plugins: Record<string, { enabled: boolean }> = {}
  if (typeof r.plugins === 'object' && r.plugins !== null && !Array.isArray(r.plugins))
    for (const [id, v] of Object.entries(r.plugins)) {
      const e = v as { enabled?: unknown } | null
      if (isPluginId(id) && e && typeof e === 'object' && typeof e.enabled === 'boolean')
        plugins[id] = { enabled: e.enabled }
    }
  const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d)
  const d = DEFAULT_SETTINGS
  return {
    lang: oneOf(r.lang, ['system', 'zh', 'en'], d.lang),
    theme: oneOf(r.theme, ['system', 'light', 'dark'], d.theme),
    newSession: sanitizeNewSession(r.newSession),
    notifications: {
      permission: bool(n.permission, d.notifications.permission),
      ask: bool(n.ask, d.notifications.ask),
      turnEnd: bool(n.turnEnd, d.notifications.turnEnd)
    },
    diff: {
      layout: oneOf(df.layout, ['unified', 'split'], d.diff.layout),
      hideWhitespace: bool(df.hideWhitespace, d.diff.hideWhitespace),
      wordHighlight: bool(df.wordHighlight, d.diff.wordHighlight),
      paneWidth:
        typeof df.paneWidth === 'number' && Number.isFinite(df.paneWidth) && df.paneWidth >= 420
          ? Math.round(df.paneWidth)
          : d.diff.paneWidth
    },
    git: {
      branchPrefix:
        typeof g.branchPrefix === 'string' && /^[A-Za-z0-9._-]{1,30}$/.test(g.branchPrefix)
          ? g.branchPrefix
          : d.git.branchPrefix,
      worktreeRoot:
        typeof g.worktreeRoot === 'string' && g.worktreeRoot !== '' ? g.worktreeRoot : null,
      worktreeByRepo: byRepo
    },
    closeToTray: bool(r.closeToTray, d.closeToTray),
    appearance: {
      // Before there were styles, switching the starfield off was how to get a plain background.
      look: oneOf(ap.look, LOOKS, ap.starfield === false ? 'plain' : d.appearance.look),
      pet: bool(ap.pet, d.appearance.pet),
      petCoat: oneOf(ap.petCoat, PET_COATS, d.appearance.petCoat)
    },
    plugins,
    ...(isTier(r.lastTier) ? { lastTier: r.lastTier } : {}),
    ...(Array.isArray(r.lastCommands) ? { lastCommands: normalizeCommands(r.lastCommands) } : {}),
    ...(normalizeCatalog(r.lastCatalog) ? { lastCatalog: normalizeCatalog(r.lastCatalog)! } : {}),
    ...(typeof r.lastSeenAgyVersion === 'string' && r.lastSeenAgyVersion.trim()
      ? { lastSeenAgyVersion: r.lastSeenAgyVersion.trim() }
      : {}),
    ...(normalizeLastQuota(r.lastQuota) ? { lastQuota: normalizeLastQuota(r.lastQuota)! } : {}),
    ...(normalizeProbeSessionId(r.quotaProbeSessionId)
      ? { quotaProbeSessionId: normalizeProbeSessionId(r.quotaProbeSessionId)! }
      : {})
  }
}

const PROBE_SESSION_ID_RE = /^[A-Za-z0-9._-]{1,128}$/

function normalizeProbeSessionId(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  if (!trimmed || trimmed.includes('..') || !PROBE_SESSION_ID_RE.test(trimmed)) return undefined
  return trimmed
}

const MAX_QUOTA_TEXT_LENGTH = 64 * 1024
const ANSI_CSI_RE = new RegExp(String.fromCharCode(0x1b) + '\\[[0-9;?]*[ -/]*[@-~]', 'g')

function normalizeLastQuota(
  raw: unknown
): { data: unknown; text: string; fetchedAt: number } | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined
  const q = raw as Record<string, unknown>
  if (
    typeof q.text !== 'string' ||
    typeof q.fetchedAt !== 'number' ||
    !Number.isFinite(q.fetchedAt)
  )
    return undefined
  const parsed = parseUsage(q.data)
  if (!parsed) return undefined
  for (const g of parsed.groups) {
    if (g.buckets.some((b) => !Number.isFinite(b.remaining))) return undefined
  }
  const data = {
    ...(parsed.description !== undefined ? { description: parsed.description } : {}),
    groups: parsed.groups.map((g) => ({
      name: g.name,
      ...(g.description !== undefined ? { description: g.description } : {}),
      buckets: g.buckets.map((b) => ({
        id: b.id,
        name: b.name,
        window: b.window,
        ...(b.description !== undefined ? { description: b.description } : {}),
        remaining_fraction: b.remaining,
        ...(b.resetAt !== null ? { reset_time: b.resetAt } : {})
      }))
    }))
  }
  const text = q.text.replace(ANSI_CSI_RE, '').slice(0, MAX_QUOTA_TEXT_LENGTH)
  return { data, text, fetchedAt: q.fetchedAt }
}

function isTierShape(v: unknown): v is Tier {
  const t = v as Record<string, unknown> | null
  return !!t && typeof t.name === 'string'
}

function isTier(v: unknown): v is Tier & { seenAt: number } {
  const t = v as Record<string, unknown> | null
  return isTierShape(t) && typeof t.seenAt === 'number'
}

function normalizeCommands(raw: unknown[]): SlashCommand[] {
  return raw.filter(
    (c): c is SlashCommand =>
      typeof (c as SlashCommand | null)?.name === 'string' &&
      typeof (c as SlashCommand | null)?.description === 'string'
  )
}

function normalizeCatalog(raw: unknown): RuntimeCatalog | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const c = raw as Record<string, unknown>
  if (
    !Array.isArray(c.configOptions) ||
    typeof c.fetchedAt !== 'number' ||
    !Number.isFinite(c.fetchedAt)
  )
    return undefined
  const configOptions: ConfigOption[] = []
  for (const item of c.configOptions) {
    const o = item as Record<string, unknown> | null
    if (
      !o ||
      typeof o.id !== 'string' ||
      typeof o.name !== 'string' ||
      typeof o.currentValue !== 'string' ||
      !Array.isArray(o.options)
    )
      continue
    const options = o.options
      .filter(
        (x): x is { value: string; name: string; description?: string } =>
          typeof x?.value === 'string' && typeof x?.name === 'string'
      )
      .map((x) => ({
        value: x.value,
        name: x.name,
        ...(typeof x.description === 'string' ? { description: x.description } : {})
      }))
    configOptions.push({ id: o.id, name: o.name, currentValue: o.currentValue, options })
  }
  const tier = isTierShape(c.tier)
    ? {
        name: c.tier.name,
        ...(typeof c.tier.id === 'string' ? { id: c.tier.id } : {}),
        ...(typeof c.tier.upgradeUri === 'string' ? { upgradeUri: c.tier.upgradeUri } : {})
      }
    : undefined
  const commands = Array.isArray(c.commands) ? normalizeCommands(c.commands) : undefined
  return {
    configOptions,
    ...(tier ? { tier } : {}),
    ...(commands ? { commands } : {}),
    fetchedAt: c.fetchedAt
  }
}

/** A settings update: top-level fields optional, and `git` may carry only the keys that changed. */
export type SettingsPatch = Omit<Partial<AppSettings>, 'git' | 'appearance'> & {
  git?: Partial<AppSettings['git']>
  appearance?: Partial<AppSettings['appearance']>
}

/** Patch semantics: top-level fields replace, `newSession`, `notifications`, `diff`, `appearance` and `git` merge
 * (`git.worktreeByRepo` per repo key); `plugins` merges per plugin id. */
export function mergeSettings(base: AppSettings, patch: SettingsPatch): AppSettings {
  return normalizeSettings({
    ...base,
    ...patch,
    newSession: { ...base.newSession, ...patch.newSession },
    notifications: { ...base.notifications, ...patch.notifications },
    diff: { ...base.diff, ...patch.diff },
    appearance: { ...base.appearance, ...patch.appearance },
    plugins: { ...base.plugins, ...patch.plugins },
    git: {
      ...base.git,
      ...patch.git,
      worktreeByRepo: { ...base.git.worktreeByRepo, ...patch.git?.worktreeByRepo }
    }
  })
}
