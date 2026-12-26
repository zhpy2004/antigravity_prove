import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { vi } from 'vitest'
import { emptyView, applyUpdate } from '../../src/shared/transcript'
import type { AgyApi } from '../../src/shared/ipc-contract'
import { DEFAULT_SETTINGS, mergeSettings } from '../../src/shared/app-settings'
import type { AppSettings } from '../../src/shared/app-settings'
import type { AcpSessionUpdate, SessionView } from '../../src/shared/types'

export const fx = (n: string) =>
  JSON.parse(readFileSync(resolve(__dirname, '../fixtures', n), 'utf8'))

export function turn1View(): SessionView {
  const init = fx('session-new.json')
  const base = emptyView('s1', {
    configOptions: init.configOptions,
    tierName: 'Antigravity Starter Quota',
    cwd: 'C:\\work\\proj'
  })
  return (fx('turn1-updates.json') as AcpSessionUpdate[]).reduce(applyUpdate, base)
}

export function fakeApi(): AgyApi & { [K in keyof AgyApi]: ReturnType<typeof vi.fn> } {
  let settings: AppSettings = { ...DEFAULT_SETTINGS }
  return {
    newSession: vi.fn(async () => ({ sessionId: 'new', configOptions: [] })),
    forkSession: vi.fn(async () => ({
      init: { sessionId: 'fork', configOptions: [] },
      cwd: 'C:\\w'
    })),
    loadSession: vi.fn(async (id: string) => ({ sessionId: id, configOptions: [] })),
    resumeSession: vi.fn(async (id: string) => ({ sessionId: id, configOptions: [] })),
    setAdditionalDirectories: vi.fn(async () => 'reloaded' as const),
    sessionSnapshot: vi.fn(async () => null),
    closeSession: vi.fn(async () => {}),
    loadedIds: vi.fn(async () => []),
    changeConversation: vi.fn(
      async (_id: string, labels: import('../../src/shared/types').ConversationLabels) => labels
    ),
    listSessions: vi.fn(async () => []),
    send: vi.fn(async () => 'sent' as const),
    cancel: vi.fn(async () => {}),
    sendNow: vi.fn(async () => {}),
    resolvePermission: vi.fn(async () => {}),
    answerAsk: vi.fn(async () => {}),
    setConfig: vi.fn(async () => {}),
    queueOp: vi.fn(async () => {}),
    queueList: vi.fn(async () => []),
    pickFolder: vi.fn(async () => null),
    restartAgent: vi.fn(async () => {}),
    onEvent: vi.fn(() => () => {}),
    getSettings: vi.fn(async () => settings),
    updateSettings: vi.fn(
      async (p: Partial<AppSettings>) => (settings = mergeSettings(settings, p))
    ),
    agentInfo: vi.fn(async () => ({ info: null, loggedOut: false })),
    agyCli: vi.fn(async (command: string) => ({
      ok: false,
      command,
      reason: 'failed',
      text: '',
      fetchedAt: 0
    })),
    agyChangelog: vi.fn(async () => ''),
    usageLog: vi.fn(async () => []),
    usageSnapshots: vi.fn(async () => []),
    logout: vi.fn(async () => {}),
    authenticate: vi.fn(async () => {}),
    openExternal: vi.fn(async () => {}),
    authSelected: vi.fn(async () => null),
    appInfo: vi.fn(async () => ({ appVersion: '0.1.0', agyPath: 'C:\\agy.exe' })),
    runtimeCatalog: vi.fn(async () => null),
    refreshRuntimeCatalog: vi.fn(async () => ({
      catalog: null,
      usage: { ok: false, command: 'usage', reason: 'failed', text: '', fetchedAt: 0 },
      ok: false
    })),
    refreshAccountQuota: vi.fn(async () => ({
      ok: false,
      command: 'usage',
      reason: 'failed',
      text: '',
      fetchedAt: 0
    })),
    setCatalogSurface: vi.fn(async () => {}),
    agyUpgradeState: vi.fn(async () => ({ upgrade: null, versionNotice: null })),
    acknowledgeAgyVersion: vi.fn(async () => {}),
    saveAttachment: vi.fn(async (name: string, mimeType: string) => ({
      kind: mimeType.startsWith('image/') ? 'image' : 'file',
      path: `C:\\att\\${name}`,
      name,
      mimeType
    })),
    pickFiles: vi.fn(async () => []),
    searchFiles: vi.fn(async () => []),
    loginWithGoogle: vi.fn(async () => {}),
    gitChanges: vi.fn(async () => ({
      repo: { kind: 'not_repo' },
      files: [],
      additions: 0,
      deletions: 0,
      dirty: false
    })),
    gitDiff: vi.fn(async () => ({
      repo: { kind: 'not_repo' },
      files: [],
      additions: 0,
      deletions: 0,
      dirty: false,
      patch: ''
    })),
    gitBranches: vi.fn(async () => ({ defaultBranch: null, local: [], remote: [] })),
    gitSetCompare: vi.fn(async () => {}),
    gitPr: vi.fn(async () => ({
      gh: { installed: false, authed: false, github: null },
      branch: null,
      pr: null,
      pushed: false,
      dirty: false
    })),
    openCompare: vi.fn(async () => 'opened' as const),
    revealPath: vi.fn(async () => {}),
    openPath: vi.fn(async () => {}),
    previewPathInfo: vi.fn(async (_id: string, path: string) => ({ kind: 'file' as const, path })),
    explorePath: vi.fn(async () => {}),
    mcpApp: vi.fn(async () => ({ cards: [] })),
    widgetPreview: vi.fn(async () => 'agy-widget://preview/test'),
    previewFile: vi.fn(async () => ({ kind: 'text' as const, text: 'Preview' })),
    archiveSession: vi.fn(async () => ({ ok: true as const })),
    unarchiveSession: vi.fn(async () => {}),
    repoInfo: vi.fn(async () => ({
      repo: { kind: 'not_repo' as const },
      defaultBranch: null,
      branches: null
    })),
    createWorktree: vi.fn(async () => ({ id: 'wt1', cwd: 'C:\\wt\\wt1' })),
    cancelWorktree: vi.fn(async () => {}),
    attachWorktreeSession: vi.fn(async () => {}),
    pathForFile: vi.fn((f: File) => `C:\\drop\\${f.name}`),
    pluginList: vi.fn(async () => []),
    setPluginEnabled: vi.fn(async () => {}),
    pluginCall: vi.fn(async () => undefined),
    work: vi.fn(async () => ({ runs: [], sessions: [], schedules: [], findings: [] })),
    dev: vi.fn(async () => ({ terminals: [] })),
    extension: vi.fn(async () => ({ skills: [] })),
    inspectMcp: vi.fn(async () => ({})),
    managedMcp: vi.fn(async () => []),
    sessionMcp: vi.fn(async () => []),
    setSessionMcp: vi.fn(async () => 'reloaded' as const),
    changeMcp: vi.fn(async () => 'saved' as const),
    sessionFeatures: vi.fn(async () => []),
    setSessionFeature: vi.fn(async () => 'reloaded' as const),
    activityList: vi.fn(async (sessionId: string) => ({
      sessionId,
      running: [],
      completed: [],
      updatedAt: 0
    })),
    activityDetail: vi.fn(async () => null),
    activityWatch: vi.fn(async () => {}),
    activityClear: vi.fn(async (sessionId: string) => ({
      sessionId,
      running: [],
      completed: [],
      updatedAt: 0
    })),
    onHost: vi.fn(() => () => {})
  } as never
}
