// Dev-only design preview: the real App wired to a fake AgyApi that replays the Phase 1
// fixtures plus host events (plan, approval, question, queue). Open
// http://localhost:5173/preview.html while `npm run dev` runs. Never touches agy.
//   ?view=welcome   no session opened (welcome screen)
//   ?view=idle      finished turn with recap instead of a live one
//   ?page=plugins   every plugin slot filled by the test plugin, menus open (&empty=1: no plugins)
import './styles.css'

import { createRoot } from 'react-dom/client'
import App from './App'
import { DEFAULT_SETTINGS } from '../../shared/app-settings'
import type { AgyApi } from '../../shared/ipc-contract'
import type {
  AcpSessionUpdate,
  ManagerEvent,
  QueuedPrompt,
  PermissionView,
  SessionInit
} from '../../shared/types'
import turn1 from '../../../test/fixtures/turn1-updates.json'
import sessionNew from '../../../test/fixtures/session-new.json'
import permissionWrite from '../../../test/fixtures/permission-write.json'
import cliInit from '../../../test/fixtures/agy-cli/initialize.json'
import cliUsage from '../../../test/fixtures/agy-cli/usage.json'
import cliCredits from '../../../test/fixtures/agy-cli/credits.json'
import cliConfig from '../../../test/fixtures/agy-cli/config.json'
import cliPermissions from '../../../test/fixtures/agy-cli/permissions.json'
import cliHooks from '../../../test/fixtures/agy-cli/hooks.json'
import cliSkills from '../../../test/fixtures/agy-cli/skills.json'
import type { AgyCliCommand } from '../../shared/agy-cli-data'
import type { AppSettings } from '../../shared/app-settings'
import { I18nProvider } from './I18nProvider'
import { Pet } from './components/Pet'
import type { PetMood } from './pet'
import type { UsageEntry } from '../../shared/usage-summary'
import type { UsageSnapshot } from '../../shared/usage-snapshot'
import { renderPluginsPreview } from './preview-plugins'
import { WorkspaceDesign, type DesignVersion } from './design/WorkspaceDesign'

const params = new URLSearchParams(location.search)
// The host adds the full-access mode to agy's list (src/main/full-access.ts): show it here too.
const previewOptions = sessionNew.configOptions.map((o) =>
  o.id === 'mode'
    ? { ...o, options: [...o.options, { value: 'full-access', name: 'Full access' }] }
    : o
)
const prototype = document.documentElement.hasAttribute('data-client-prototype')
const view = params.get('view') ?? (prototype ? 'welcome' : 'running')
const SID = 'preview-1'
let listeners: ((e: ManagerEvent) => void)[] = []
const emit = (e: ManagerEvent): void => listeners.forEach((l) => l(e))
const later = (ms = 20): Promise<void> => new Promise((r) => setTimeout(r, ms))

const queue: QueuedPrompt[] = [
  { id: 'q1', sessionId: SID, text: 'Then add a test for the empty file case', createdAt: 1 },
  { id: 'q2', sessionId: SID, text: 'And update the README', createdAt: 2 }
]

async function replay(): Promise<void> {
  for (const u of turn1 as AcpSessionUpdate[]) emit({ sessionId: SID, type: 'update', update: u })
  if (view === 'idle') {
    emit({
      sessionId: SID,
      type: 'host',
      event: {
        kind: 'wrapup',
        recap:
          'Read hello.txt, wrote out.txt and ran the shell check; all four steps passed. Nothing is committed yet.',
        actions: [
          { label: 'Commit it', prompt: 'commit the change' },
          { label: 'Not now', prompt: 'not now' }
        ]
      }
    })
    return
  }
  emit({
    sessionId: SID,
    type: 'host',
    event: { kind: 'turn_start', text: 'Now refactor the parser and add tests' }
  })
  emit({
    sessionId: SID,
    type: 'update',
    update: {
      sessionUpdate: 'agent_message_chunk',
      content: {
        type: 'text',
        text: 'I checked [parser.ts:4](src/parser.ts:4) and [the notes](docs/notes.md) in [docs](docs).'
      }
    }
  })
  emit({
    sessionId: SID,
    type: 'host',
    event: {
      kind: 'plan',
      steps: [
        { content: 'Read the parser module', status: 'completed' },
        { content: 'Split tokenizer from parser', status: 'in_progress' },
        { content: 'Add tests for edge cases', status: 'pending' },
        { content: 'Run the full suite', status: 'pending' }
      ]
    }
  })
  emit({
    sessionId: SID,
    type: 'host',
    event: {
      kind: 'permission',
      requestKey: 'perm-1',
      params:
        params.get('permission') === 'mcp'
          ? {
              sessionId: SID,
              toolCall: {
                toolCallId: 'm1',
                name: 'mcp_browser_navigate',
                title: params.get('lang') === 'en' ? 'Visit website' : '访问网页',
                args: {
                  url: 'https://docs.example.org/guide?token=••••',
                  method: 'GET',
                  headers: '••••'
                }
              },
              options: (permissionWrite as PermissionView).options,
              canRemember: false,
              preview: { redacted: true, truncated: false, conflict: false }
            }
          : { ...(permissionWrite as PermissionView), canRemember: false, sensitivePath: true }
    }
  })
  emit({
    sessionId: SID,
    type: 'host',
    event: {
      kind: 'ask',
      askId: 'ask-1',
      questions: [
        {
          header: 'Tests',
          question: 'Where should the new tests live?',
          options: [
            { label: 'Next to the source', description: 'parser.test.ts beside parser.ts' },
            { label: 'In test/', description: 'Matches the existing layout' }
          ]
        },
        {
          question: 'Which cases should be covered?',
          multiSelect: true,
          options: [{ label: 'Empty file' }, { label: 'Blank lines' }]
        }
      ]
    }
  })
  emit({ sessionId: SID, type: 'queue', items: queue })
}

const ok = async (): Promise<void> => {}
const CLI: Record<AgyCliCommand, { response: string; command: { data: unknown } }> = {
  usage: cliUsage,
  credits: cliCredits,
  config: cliConfig,
  permissions: cliPermissions,
  hooks: cliHooks,
  skills: cliSkills,
  mcp: { response: '', command: { data: [] } },
  plugins: { response: '', command: { data: [] } }
}
let previewSettings: AppSettings = {
  ...DEFAULT_SETTINGS,
  lastTier: { ...cliInit.sessionNewMeta.antigravity.tier, seenAt: Date.now() - 3600e3 },
  lastCommands: [
    { name: 'goal', description: 'Run until the specified goal is completely finished.' },
    { name: 'compact', description: 'Compact the conversation now.' },
    {
      name: 'schedule',
      description: 'Run an instruction on a recurring schedule or as a one-time timer.'
    },
    {
      name: 'swarm',
      description: '(Preview & Quota Heavy) Run a swarm: several agents working in parallel.'
    }
  ]
}

const api: AgyApi = {
  closeSession: () => Promise.resolve(),
  async loadedIds() {
    return [SID]
  },
  async changeConversation(_id, labels) {
    return labels
  },
  async setAdditionalDirectories() {
    return 'reloaded'
  },
  async listSessions() {
    return [
      {
        sessionId: SID,
        title: 'Phase 1 Core Probe',
        cwd: '/E%3A/demo-workspace',
        source: 'app',
        inProject: true,
        updatedAt: new Date(Date.now() - 5 * 60e3).toISOString()
      },
      {
        sessionId: 'n1',
        title: '开始连载第二卷第11章',
        cwd: '/d%3A/sample-notes',
        source: 'desktop',
        inProject: true,
        updatedAt: new Date(Date.now() - 4 * 86400e3).toISOString()
      },
      {
        sessionId: 'n2',
        title: '开始连载第二卷第1章',
        cwd: '/d%3A/sample-notes',
        source: 'desktop',
        inProject: true,
        updatedAt: new Date(Date.now() - 5 * 86400e3).toISOString()
      },
      {
        sessionId: 'n3',
        title: 'AI Custom Web Novel Creation',
        cwd: '/d%3A/sample-notes',
        source: 'desktop',
        inProject: true,
        updatedAt: new Date(Date.now() - 7 * 86400e3).toISOString()
      },
      {
        sessionId: 'c1',
        title: 'Red Panda Riding Bicycle',
        cwd: 'C:\\agy-home',
        source: 'desktop',
        inProject: false,
        updatedAt: new Date(Date.now() - 9 * 3600e3).toISOString()
      }
    ]
  },
  async loadSession(id) {
    if (id === SID) {
      await later()
      await replay()
    }
    return {
      sessionId: id,
      configOptions: previewOptions,
      tierName: 'Antigravity Starter Quota'
    } as SessionInit
  },
  async resumeSession(id) {
    return {
      sessionId: id,
      configOptions: previewOptions,
      tierName: 'Antigravity Starter Quota'
    } as SessionInit
  },
  async sessionSnapshot() {
    return null
  },
  async newSession() {
    return {
      sessionId: 'new-1',
      configOptions: previewOptions,
      tierName: 'Antigravity Starter Quota'
    } as SessionInit
  },
  async forkSession() {
    throw Error('FORK_SESSION')
  },
  async send() {
    return 'sent'
  },
  cancel: ok,
  sendNow: ok,
  async resolvePermission(sessionId, requestKey, choice) {
    emit({
      sessionId,
      type: 'host',
      event: {
        kind: 'permission_resolved',
        requestKey,
        resolution: choice === 'allow' ? 'allowed' : choice === 'deny' ? 'denied' : 'cancelled'
      }
    })
  },
  async answerAsk(sessionId, askId, answers) {
    emit({ sessionId, type: 'host', event: { kind: 'ask_resolved', askId, answers } })
  },
  async setConfig() {
    return undefined
  },
  async getSettings() {
    return previewSettings
  },
  async updateSettings(p) {
    previewSettings = { ...previewSettings, ...p } as AppSettings
    return previewSettings
  },
  async agentInfo() {
    return {
      info: {
        name: cliInit.agentInfo.name,
        version: cliInit.agentInfo.version,
        authMethods: cliInit.authMethods,
        promptCapabilities: { image: true, embeddedContext: true },
        canLogout: true
      },
      loggedOut: false
    }
  },
  // The real agy 1.5.9 answers recorded in test/fixtures/agy-cli/.
  async agyCli(command) {
    const f = CLI[command]
    return { ok: true, command, data: f.command.data, text: f.response, fetchedAt: Date.now() }
  },
  async agyChangelog() {
    return ''
  },
  async runtimeCatalog() {
    return { configOptions: previewOptions, fetchedAt: Date.now() }
  },
  async refreshRuntimeCatalog() {
    const f = CLI.usage
    const usage = {
      ok: true as const,
      command: 'usage' as const,
      data: f.command.data,
      text: f.response,
      fetchedAt: Date.now()
    }
    return { catalog: { configOptions: previewOptions, fetchedAt: Date.now() }, usage, ok: true }
  },
  async refreshAccountQuota() {
    const f = CLI.usage
    return {
      ok: true as const,
      command: 'usage' as const,
      data: f.command.data,
      text: f.response,
      fetchedAt: Date.now()
    }
  },
  setCatalogSurface: ok,
  async agyUpgradeState() {
    return { upgrade: null, versionNotice: null }
  },
  acknowledgeAgyVersion: ok,
  async pluginList() {
    return []
  },
  setPluginEnabled: ok,
  async pluginCall() {
    return undefined
  },
  async work() {
    return { runs: [], sessions: [], schedules: [], findings: [] }
  },
  async dev() {
    return { terminals: [] }
  },
  async extension() {
    return { skills: [] }
  },
  async inspectMcp() {
    return {}
  },
  async managedMcp() {
    return []
  },
  async changeMcp() {
    return 'cancelled' as const
  },
  async sessionMcp() {
    return []
  },
  async setSessionMcp() {
    return 'reloaded' as const
  },
  async sessionFeatures() {
    return []
  },
  async setSessionFeature() {
    return 'reloaded'
  },
  // ~7 days of deterministic readings (every 3 hours) for both groups of the real /usage sample.
  async usageSnapshots(days) {
    const hour = 3_600_000
    const now = Date.now()
    const out: UsageSnapshot[] = []
    for (let h = days * 24; h >= 0; h -= 3) {
      const t = (days * 24 - h) / (days * 24) // 0 → 1 across the range
      out.push({
        at: now - h * hour,
        buckets: [
          { group: 'Gemini Models', window: 'weekly', remaining: Math.max(0, 1 - t * 1.05) },
          { group: 'Claude and GPT models', window: 'weekly', remaining: 1 - 0.35 * t },
          {
            group: 'Claude and GPT models',
            window: '5h',
            remaining: 0.5 + 0.45 * Math.cos((h / 5) * Math.PI)
          }
        ]
      })
    }
    return out
  },
  async usageLog(days) {
    const day = 86_400_000
    const now = Date.now()
    const recent: UsageEntry[] = [
      {
        at: now - 2 * day,
        sessionId: 'p',
        model: 'Gemini 4 Hydrogen',
        durationMs: 412_000,
        stopReason: 'end_turn',
        toolCalls: 9,
        quotaError: false
      },
      {
        at: now - day,
        sessionId: 'p',
        model: 'Gemini 3.8 Flash',
        durationMs: 95_000,
        stopReason: 'error',
        toolCalls: 0,
        quotaError: true
      },
      {
        at: now - 3600e3,
        sessionId: 'p',
        model: 'Claude Sonnet 4.6 (Thinking)',
        durationMs: 48_000,
        stopReason: 'end_turn',
        toolCalls: 3,
        quotaError: false
      },
      {
        at: now - 1800e3,
        sessionId: 'p',
        model: 'Claude Sonnet 4.6 (Thinking)',
        durationMs: 21_000,
        stopReason: 'cancelled',
        toolCalls: 1,
        quotaError: false
      }
    ]
    // ~60 days of history from a seeded generator (stable screenshots); the last 10 days carry
    // token figures and a folder, older ones look like pre-upgrade entries without them.
    let seed = 20261201
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) % 4294967296
      return seed / 4294967296
    }
    const MODELS = ['Claude Sonnet 4.6 (Thinking)', 'Gemini 4 Hydrogen', 'Gemini 3.8 Flash']
    const FOLDERS = ['C:\\work\\antigravity', 'C:\\work\\notes']
    const generated: UsageEntry[] = []
    for (let d = 59; d >= 3; d--) {
      if (rand() < 0.3) continue
      const n = 1 + Math.floor(rand() * 6)
      for (let i = 0; i < n; i++) {
        const output = 400 + Math.floor(rand() * 3000)
        const input = 4000 + Math.floor(rand() * 40_000)
        const e: UsageEntry = {
          at: now - d * day + i * 1_800_000,
          sessionId: `p${d}-${i % 2}`,
          model: MODELS[Math.floor(rand() * MODELS.length)],
          durationMs: 8000 + Math.floor(rand() * 60_000),
          stopReason: 'end_turn',
          toolCalls: Math.floor(rand() * 8),
          quotaError: false
        }
        if (d < 10) {
          const cached = Math.floor(input * (0.4 + rand() * 0.4))
          Object.assign(e, {
            inputTokens: input,
            outputTokens: output,
            cachedReadTokens: cached,
            totalTokens: input + cached + output,
            cwd: FOLDERS[Math.floor(rand() * FOLDERS.length)]
          })
        }
        generated.push(e)
      }
    }
    const since = now - days * day
    return [...generated, ...recent].filter((e) => e.at >= since)
  },
  logout: ok,
  authenticate: ok,
  openExternal: ok,
  async authSelected() {
    return 'oauth-personal'
  },
  async saveAttachment(name, mimeType) {
    return { kind: 'image', path: name, name, mimeType }
  },
  async pickFiles() {
    return []
  },
  loginWithGoogle: ok,
  async gitChanges() {
    return { repo: { kind: 'not_repo' }, files: [], additions: 0, deletions: 0, dirty: false }
  },
  async gitDiff() {
    return {
      repo: { kind: 'not_repo' },
      files: [],
      additions: 0,
      deletions: 0,
      dirty: false,
      patch: ''
    }
  },
  async gitBranches() {
    return { defaultBranch: null, local: [], remote: [] }
  },
  gitSetCompare: ok,
  async gitPr() {
    return {
      gh: { installed: false, authed: false, github: null },
      branch: null,
      pr: null,
      pushed: false,
      dirty: false
    }
  },
  async openCompare() {
    return 'opened' as const
  },
  revealPath: ok,
  openPath: ok,
  async previewPathInfo(_id, path) {
    return { kind: path === 'docs' ? 'directory' : 'file', path }
  },
  explorePath: ok,
  async mcpApp() {
    return { cards: [] }
  },
  async widgetPreview() {
    throw Error('WIDGET_DENIED')
  },
  async previewFile(_id, path) {
    if (path === 'docs')
      return {
        kind: 'directory',
        path,
        parent: null,
        entries: [{ kind: 'file', path: 'docs/notes.md' }]
      }
    if (path.endsWith('.md'))
      return {
        kind: 'markdown',
        text: '# Parser notes\n\nSee [parser.ts](../src/parser.ts#L4) for the empty file case.'
      }
    if (path.endsWith('.ts'))
      return {
        kind: 'text',
        text: '// Text parser\n\nexport function parse(text: string) {\n  return text.trim()\n}'
      }
    return { kind: 'text', text: 'Preview of ' + path }
  },
  async archiveSession() {
    return { ok: true as const }
  },
  unarchiveSession: ok,
  async repoInfo() {
    return { repo: { kind: 'not_repo' as const }, defaultBranch: null, branches: null }
  },
  async createWorktree() {
    return { id: 'preview', cwd: 'E:\\demo-workspace' }
  },
  cancelWorktree: ok,
  attachWorktreeSession: ok,
  async searchFiles() {
    return ['src/parser.ts', 'src/tokenizer.ts']
  },
  pathForFile: (f) => f.name,
  async appInfo() {
    return { appVersion: '1.0.0', agyPath: 'C:\\Users\\you\\.gemini\\bin\\agy.exe' }
  },
  onHost() {
    return () => {}
  },
  queueOp: ok,
  async queueList() {
    return queue
  },
  async pickFolder() {
    return 'E:\\demo-workspace'
  },
  restartAgent: ok,
  async activityList(sessionId) {
    return { sessionId, running: [], completed: [], updatedAt: Date.now() }
  },
  async activityDetail() {
    return null
  },
  activityWatch: ok,
  async activityClear(sessionId) {
    return { sessionId, running: [], completed: [], updatedAt: Date.now() }
  },
  onEvent(cb) {
    listeners.push(cb)
    return () => {
      listeners = listeners.filter((l) => l !== cb)
    }
  }
}

const page = params.get('page')
if (prototype) {
  void Promise.all([import('./prototype/client'), import('./prototype/MaterialComparison')]).then(
    async ([{ createPrototype }, { MaterialComparison }]) => {
      const client = await createPrototype(api, previewOptions)
      createRoot(document.getElementById('root')!).render(
        <MaterialComparison>
          <App api={client} />
        </MaterialComparison>
      )
    }
  )
} else if (page === 'plugins') {
  renderPluginsPreview(
    api,
    previewOptions.find((o) => o.id === 'mode')
  )
} else if (page === 'pet') {
  // ?page=pet[&scheme=...]: every pet pose in both coats, sitting on composer-shaped boxes, so the
  // real CSS (position, animation, bubble) can be screenshotted without driving a session.
  const MOODS: PetMood[] = ['idle', 'work', 'wait', 'error', 'done']
  createRoot(document.getElementById('root')!).render(
    <I18nProvider initial={params.get('lang') === 'zh' ? 'zh' : 'en'}>
      <div
        style={{
          padding: 24,
          display: 'grid',
          gap: 8,
          background: 'var(--bg)',
          minHeight: '100vh'
        }}
      >
        {(['purple', 'black'] as const).map((coat) => (
          <div
            key={coat}
            style={{ display: 'flex', flexWrap: 'wrap', gap: '48px 16px', paddingTop: 48 }}
          >
            {MOODS.map((mood) => (
              <div key={mood} className="composer" style={{ width: 640, height: 56 }}>
                <span style={{ padding: 12, color: 'var(--muted)', fontSize: 12 }}>
                  {coat} · {mood}
                </span>
                <Pet mood={mood} coat={coat} />
              </div>
            ))}
          </div>
        ))}
      </div>
    </I18nProvider>
  )
} else {
  const design = (params.get('design') as DesignVersion | null) ?? 'visual'
  createRoot(document.getElementById('root')!).render(
    <WorkspaceDesign version={design}>
      <App api={api} />
    </WorkspaceDesign>
  )
}

if (!prototype && params.get('page') === 'settings') {
  // ?page=settings[&section=usage]: open the settings page the way a user would (sidebar gear,
  // then the section tab). Preview-only; App's own state is untouched.
  const section = params.get('section')
  const openSettings = (): void => {
    const gear = document.querySelector<HTMLButtonElement>('.sidebar-settings')
    if (!gear) return void setTimeout(openSettings, 50)
    gear.click()
    if (!section) return
    const pickTab = (): void => {
      const nested = section === 'plugins' || section === 'mcp'
      const tab = document.getElementById(
        `settings-tab-${nested || section === 'skills' ? 'extensions' : section}`
      )
      if (nested && tab) {
        const child = document.getElementById(`ext-${section}`)
        if (child) return child.click()
        tab.click()
        return void setTimeout(pickTab, 50)
      }
      if (tab) tab.click()
      else setTimeout(pickTab, 50)
    }
    pickTab()
  }
  openSettings()
} else if (!prototype && view !== 'welcome' && page !== 'plugins' && page !== 'pet') {
  // Open the first session the way a user would.
  const tryOpen = (): void => {
    const item = document.querySelector<HTMLButtonElement>('.sidebar-item')
    if (item) item.click()
    else setTimeout(tryOpen, 50)
  }
  tryOpen()
}
