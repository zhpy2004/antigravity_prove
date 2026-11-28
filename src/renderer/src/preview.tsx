// Dev-only design preview: the real App wired to a fake AgyApi that replays the Phase 1
// fixtures plus host events (plan, approval, question, queue). Open
// http://localhost:5173/preview.html while `npm run dev` runs. Never touches agy.
//   ?view=welcome   no session opened (welcome screen)
//   ?view=idle      finished turn with recap instead of a live one
import './styles.css'

import { createRoot } from 'react-dom/client'
import App from './App'
import { DEFAULT_SETTINGS } from '../../shared/app-settings'
import type { AgyApi } from '../../shared/ipc-contract'
import type {
  AcpSessionUpdate,
  ManagerEvent,
  QueuedPrompt,
  RequestPermissionParams,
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

const params = new URLSearchParams(location.search)
const view = params.get('view') ?? 'running'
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
      content: { type: 'text', text: "I'll start by reading the parser module." }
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
      params: permissionWrite as RequestPermissionParams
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
  skills: cliSkills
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
        title: '检查示例文档第二节',
        cwd: '/d%3A/sample-notes',
        source: 'desktop',
        inProject: true,
        updatedAt: new Date(Date.now() - 4 * 86400e3).toISOString()
      },
      {
        sessionId: 'n2',
        title: '检查示例文档第一节',
        cwd: '/d%3A/sample-notes',
        source: 'desktop',
        inProject: true,
        updatedAt: new Date(Date.now() - 5 * 86400e3).toISOString()
      },
      {
        sessionId: 'n3',
        title: 'Example notes project',
        cwd: '/d%3A/sample-notes',
        source: 'desktop',
        inProject: true,
        updatedAt: new Date(Date.now() - 7 * 86400e3).toISOString()
      },
      {
        sessionId: 'c1',
        title: 'Example illustration',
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
      configOptions: sessionNew.configOptions,
      tierName: 'Antigravity Starter Quota'
    } as SessionInit
  },
  async newSession() {
    return {
      sessionId: 'new-1',
      configOptions: sessionNew.configOptions,
      tierName: 'Antigravity Starter Quota'
    } as SessionInit
  },
  async send() {
    return 'sent'
  },
  cancel: ok,
  sendNow: ok,
  resolvePermission: ok,
  answerAsk: ok,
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
  async usageLog() {
    const day = 86_400_000
    const now = Date.now()
    return [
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
  onEvent(cb) {
    listeners.push(cb)
    return () => {
      listeners = listeners.filter((l) => l !== cb)
    }
  }
}

createRoot(document.getElementById('root')!).render(<App api={api} />)

if (view !== 'welcome') {
  // Open the first session the way a user would.
  const tryOpen = (): void => {
    const item = document.querySelector<HTMLButtonElement>('.sidebar-item')
    if (item) item.click()
    else setTimeout(tryOpen, 50)
  }
  tryOpen()
}
