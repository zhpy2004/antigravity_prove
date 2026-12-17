import { isPluginId } from './plugin-api'
import type { Tier } from './types'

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
  defaultView: 'normal' | 'thinking' | 'verbose'
  /** Mode / model / thinking level for new sessions (also what the welcome screen last picked). */
  newSession: { model?: string; thought_level?: string; mode?: string }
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
  lastCommands?: { name: string; description: string }[]
}

export const DEFAULT_SETTINGS: AppSettings = {
  lang: 'system',
  theme: 'system',
  defaultView: 'normal',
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
const strings = (v: unknown): Record<string, string> =>
  typeof v === 'object' && v !== null
    ? Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x === 'string'))
    : {}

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
  const ns = strings(r.newSession)
  return {
    lang: oneOf(r.lang, ['system', 'zh', 'en'], d.lang),
    theme: oneOf(r.theme, ['system', 'light', 'dark'], d.theme),
    defaultView: oneOf(r.defaultView, ['normal', 'thinking', 'verbose'], d.defaultView),
    newSession: {
      ...(ns.model ? { model: ns.model } : {}),
      ...(ns.thought_level ? { thought_level: ns.thought_level } : {}),
      ...(ns.mode ? { mode: ns.mode } : {})
    },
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
    ...(Array.isArray(r.lastCommands)
      ? {
          lastCommands: r.lastCommands.filter(
            (c): c is { name: string; description: string } =>
              typeof c?.name === 'string' && typeof c?.description === 'string'
          )
        }
      : {})
  }
}

function isTier(v: unknown): v is Tier & { seenAt: number } {
  const t = v as Record<string, unknown> | null
  return !!t && typeof t.name === 'string' && typeof t.seenAt === 'number'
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
