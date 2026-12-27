import { fileURLToPath as appFilePath } from 'node:url'
import type { McpAppAction } from '../shared/extensions'
import { readFileSync as readWidgetScript } from 'node:fs'
import { WidgetPreview } from './widget-preview'
import { ActivityService } from './activity-service'
import { isValidActivityItemId } from './activity-clear-store'
import { isAllowedInlineMime } from './attachments'
import { UUID_RE } from './brain-activity'
import { isSensitivePath } from './sensitive-paths'
import { readTranscriptSnapshot } from './transcript-snapshot'
import { WorkService, WORK_TOOLS } from './work-service'
import type { ScheduleInput, WorkAction } from '../shared/work'
import { describeSchedule, nextTime, scheduleTime } from '../shared/schedule-rules'
import { DevWorkspace, DEV_TOOLS } from './dev-workspace'
import type { DevAction } from '../shared/dev-workspace'
import {
  app,
  shell,
  BrowserWindow,
  ipcMain,
  protocol,
  dialog,
  Menu,
  nativeImage,
  nativeTheme,
  net,
  powerMonitor,
  safeStorage,
  systemPreferences,
  Notification,
  Tray
} from 'electron'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { locateAgy, MIN_AGY_VERSION, candidateAgyPaths } from './agy/locate'
import { AgyUpgradeWatcher } from './agy/upgrade-watcher'
import { windowColors, type WindowColors } from './window-colors'
import { AcpClient } from './agy/acp-client'
import { HostBridgeServer } from './bridge/bridge-server'
import { PromptQueue } from './queue'
import { SessionManager } from './session-manager'
import { SessionForks } from './session-forks'
import { explorePath, previewFile, previewPathInfo } from './file-preview'
import {
  ArchivedSessions,
  OwnSessions,
  annotateSessions,
  classifySessions,
  readConversationIds
} from './session-catalog'
import { SessionArchive, isArchiveMethod } from './session-archive'
import { SessionConfigStore } from './session-config'
import { MAX_ADDITIONAL_DIRS, WorkspaceScopeStore } from './workspace-scope-store'
import { AgyCli } from './agy/agy-cli'
import { AppSettingsStore } from './app-settings'
import type { AppSettings, Look } from '../shared/app-settings'
import { HostServices, isHostMethod } from './host-services'
import { GitService, isGitMethod } from './git/git-service'
import { WorktreeStore } from './git/worktree'
import { WorktreeService, isWorktreeMethod } from './git/worktree-service'
import { UsageLog } from './usage-log'
import { UsageSnapshots } from './usage-snapshots'
import { holdUntilDone, shouldNotify } from './notify'
import { TaskbarAttention } from './attention'
import { openLoginWindow } from './login-window'
import { shouldHideOnClose, trayLabels, trayStops } from './tray'
import { mainPlugins } from '@plugins/main'
import { PluginHost } from './plugins/plugin-host'
import { SessionFeatureStore } from './plugins/session-features'
import { FeatureService, sanitizeFeatures } from './plugins/feature-service'
import { mkdirSync, statSync } from 'fs'
import { McpStore } from './mcp-store'
import { windowsUserEnv } from './mcp-env'
import { Extensions, BUILTIN_SKILL_TOOL } from './extensions'
import { EXTENSION_TOOL, manageExtension } from './extension-agent'
import type { AgyPluginInfo } from '../shared/agy-cli-data'
import { McpRuntime } from './mcp-runtime'
import type { ExtensionAction, InspectAction } from '../shared/extensions'
import type { McpChange, McpChangeResult } from '../shared/managed-mcp'
import { IPC, isAgyMethod } from '../shared/ipc-contract'
import type { ManagerEvent, SessionInit } from '../shared/types'
import type { PluginInfo, SessionFeatureInfo } from '../shared/plugin-api'

const heldNotifications = new Set<object>()

let mainWindow: BrowserWindow | null = null
const attention = new TaskbarAttention(() => mainWindow)
/** System tray icon: exists while "keep running in the tray" is on. */
let tray: Tray | null = null
/** The app is really quitting (tray menu, installer, logoff): closing the window must not hide it. */
let quitting = false
let trayHintShown = false
let agyPath: string | null = null
let agyCli: AgyCli | null = null
let upgradeWatcher: AgyUpgradeWatcher | null = null
let acp: AcpClient | null = null
let manager: SessionManager | null = null
let mcpRuntime: McpRuntime | null = null
let extensions: Extensions | null = null
let extensionCli: AgyCli | null = null
const widgets = new WidgetPreview(Date.now, () =>
  readWidgetScript(
    join(app.getAppPath(), 'node_modules', '@tailwindcss', 'browser', 'dist', 'index.global.js'),
    'utf8'
  )
)
protocol.registerSchemesAsPrivileged([
  { scheme: 'agy-widget', privileges: { standard: true, secure: true } }
])

let work: WorkService | undefined
const devWorkspace = new DevWorkspace(
  () => mainWindow,
  (id) => manager?.cwdOf(id) ?? null,
  (event) => {
    if (event.type === 'dev' && event.event === 'changed')
      activityService?.notifyChange(event.sessionId)
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.host, event)
  },
  confirmWork
)
async function confirmWork(
  operation: string,
  detail: string,
  rule?: ScheduleInput
): Promise<boolean> {
  const win = mainWindow
  if (!win || win.isDestroyed()) return false
  const zh = uiLang() === 'zh'
  const titles: Record<string, string[]> = {
    schedule: [
      '启用定时任务？将按计划在此目录执行并消耗模型额度。',
      'Enable scheduled execution and model usage?'
    ],
    deleteConversation: [
      '永久删除这条已归档的会话及内容？删除后无法撤销。',
      'Permanently delete this archived conversation and its contents? This cannot be undone.'
    ],
    delete: [
      '删除此任务和执行记录？已生成的会话会保留。',
      'Delete this task and its run history? Existing conversations will remain.'
    ],
    prMerge: [
      '更改 GitHub 自动合并设置？启用后满足条件时可能立即合并。',
      'Change GitHub auto-merge? This can merge immediately.'
    ],
    prAuto: [
      '允许根据失败检查和新的可信评审触发本地修复？',
      'Automatically request local fixes for failed checks and new trusted reviews?'
    ],
    prArchive: [
      'PR 合并或关闭后自动归档空闲会话？',
      'Archive idle session after closing or merging?'
    ],
    start: ['启动项目服务？', 'Start project server?'],
    external: ['允许预览访问此站点？', 'Allow preview access to this site?'],
    collaboration: ['允许模型执行此跨会话操作？', 'Allow this cross-session action?'],
    model: ['允许模型访问终端或本地页面？', 'Allow agent access to terminal or local preview?'],
    restart: ['重新启动进程？', 'Restart process?'],
    close: ['关闭并结束进程？', 'Close and terminate process?'],
    stop: ['停止运行中的服务？', 'Stop running server?']
  }
  // Keep activation in the trusted main process, including requests originating from MCP.
  if (operation === 'schedule' && rule) {
    const next = nextTime(rule, Date.now())
    if (!next) return false
    const mode = zh
      ? { default: '默认权限', plan: '计划模式', 'accept-edits': '自动接受编辑' }[rule.mode]
      : rule.mode
    // A model may supply multiline text. Keep titles on one line and make embedded NULs
    // visible instead of letting a native dialog truncate the fields that follow them.
    const oneLine = (text: string): string => text.replace(/[\r\n\u2028\u2029]+/g, ' ')
    detail = [
      (zh ? '任务  ' : 'Task  ') + oneLine(rule.name),
      (zh ? '目录  ' : 'Folder  ') + detail,
      describeSchedule(rule, zh) + ' · ' + Intl.DateTimeFormat().resolvedOptions().timeZone,
      (zh ? '首次运行  ' : 'First run  ') + scheduleTime(next, zh),
      [
        oneLine(rule.model || (zh ? '默认模型' : 'Default model')),
        mode,
        ...(rule.skills?.length ? ['Skills  ' + rule.skills.join(', ')] : []),
        ...(rule.mcp?.length ? ['MCP  ' + rule.mcp.join(', ')] : [])
      ].join(' · '),
      rule.catchUp
        ? zh
          ? '错过时补跑一次（最近 7 天）'
          : 'Catch up once for the last 7 days'
        : '',
      (zh ? '\n任务内容\n' : '\nPrompt\n') + rule.prompt
    ]
      .filter(Boolean)
      .join('\n')
      .replaceAll('\0', '\\0')
  }
  const confirm =
    operation === 'schedule'
      ? zh
        ? '确认启用'
        : 'Enable'
      : operation === 'delete'
        ? zh
          ? '删除'
          : 'Delete'
        : zh
          ? '允许'
          : 'Allow'
  const result = await dialog.showMessageBox(win, {
    type: 'warning',
    message: titles[operation][zh ? 0 : 1],
    detail,
    buttons: [zh ? '取消' : 'Cancel', confirm],
    defaultId: 0,
    cancelId: 0
  })
  return result.response === 1
}
let managedMcp: McpStore | null = null
let bridge: HostBridgeServer | null = null
let queue: PromptQueue | null = null
let ownSessions: OwnSessions | null = null
let sessionForks: SessionForks | null = null
let sessionConfig: SessionConfigStore | null = null
let workspaceScope: WorkspaceScopeStore | null = null
/** Preferences, agy's read-only commands, agent info (see host-services.ts). */
let host: HostServices | null = null
let appSettings: AppSettingsStore | null = null
let usageLog: UsageLog | null = null
let git: GitService | null = null
let worktrees: WorktreeService | null = null
let worktreeStore: WorktreeStore | null = null
let archive: SessionArchive | null = null
let archived: ArchivedSessions | null = null
/** Plugins and the per-session feature switches; created once in boot(), reused by every agent (re)start. */
let pluginHost: PluginHost | null = null
let featureService: FeatureService | null = null
let activityService: ActivityService | null = null
/** Plugin on/off changes reload their sessions one batch after another (2 sessions at a time). */
let pluginReloads: Promise<void> = Promise.resolve()
/** Settles when the plugins have been activated (never rejects); renderer calls wait on it. */
let pluginsReady: Promise<void> = Promise.resolve()
/** agy's working dir: desktop conversations without a project report it as their cwd. */
let agyHome = ''
/** Settles when agy is up (boot or restart); IPC calls wait on it instead of racing it. */
let agentReady: Promise<void> = new Promise(() => {})
let restarting: Promise<void> | null = null

/** agyhost-mcp.mjs must live outside app.asar: agy is an external process and can't read inside it. */
function mcpScriptPath(): string {
  if (!app.isPackaged) return join(app.getAppPath(), 'resources', 'agyhost-mcp.mjs')
  return join(process.resourcesPath, 'app.asar.unpacked', 'resources', 'agyhost-mcp.mjs')
}

/** Session titles as agy reports them, for "turn finished" notifications. */
const titles = new Map<string, string>()

function broadcastLoaded(): void {
  if (mainWindow && !mainWindow.isDestroyed())
    mainWindow.webContents.send(IPC.host, { type: 'loaded', ids: manager?.loadedIds() ?? [] })
}

function forward(e: ManagerEvent): void {
  work?.event(e)
  activityService?.event(e)
  host?.onManagerEvent(e)
  attention.onEvent(e)
  if (e.type === 'update' && e.update.sessionUpdate === 'session_info_update') {
    const title = (e.update as { title?: unknown }).title
    if (typeof title === 'string') titles.set(e.sessionId, title)
  }
  notify(e)
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.event, e)
  if (e.type === 'host' && e.event.kind === 'agent_exit') broadcastLoaded()
}

function uiLang(): 'zh' | 'en' {
  const lang = host?.getSettings().lang ?? 'system'
  if (lang === 'zh' || lang === 'en') return lang
  return app.getLocale().toLowerCase().startsWith('zh') ? 'zh' : 'en'
}

/** Brings the window back (also from the tray), making one if it is gone. */
function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return createWindow()
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

/** Creates or removes the tray icon to match the setting; with it gone, a hidden window comes back. */
function syncTray(): void {
  const want = host?.getSettings().closeToTray === true
  if (want && !tray) {
    const labels = trayLabels(uiLang())
    tray = new Tray(nativeImage.createFromPath(icon).resize({ width: 16, height: 16 }))
    tray.setToolTip(labels.tooltip)
    tray.on('right-click', () => {
      const lang = uiLang()
      const menu = trayLabels(lang)
      tray?.popUpContextMenu(
        Menu.buildFromTemplate([
          { label: menu.show, click: showMainWindow },
          ...trayStops(lang, manager?.runningTurns() ?? []),
          { type: 'separator' },
          { label: menu.quit, click: () => app.quit() }
        ])
      )
    })
    tray.on('click', showMainWindow)
  } else if (!want && tray) {
    tray.destroy()
    tray = null
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) showMainWindow()
  }
}

/** System notification while the window is in the background (per the app settings). */
function notify(e: ManagerEvent): void {
  if (!host || !mainWindow || mainWindow.isDestroyed() || !Notification.isSupported()) return
  const settings = host.getSettings()
  const lang =
    settings.lang === 'system'
      ? app.getLocale().toLowerCase().startsWith('zh')
        ? 'zh'
        : 'en'
      : settings.lang
  const n = shouldNotify(e, settings, {
    focused: mainWindow.isFocused(),
    lang,
    title: titles.get(e.sessionId)
  })
  if (!n) return
  const note = new Notification({ title: n.title, body: n.body })
  note.on('click', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
    host?.activate(e.sessionId)
  })
  holdUntilDone(note, heldNotifications)
  note.show()
}

async function startAgent(): Promise<void> {
  if (!agyPath || !bridge || !queue) throw new Error('not initialized')
  const client = AcpClient.spawn(agyPath, ['acp', '--process-per-session'], { cwd: agyHome })
  let info
  try {
    info = await client.initialize()
  } catch (e) {
    client.dispose()
    throw e
  }
  host?.setAgentInfo(info)
  const m = new SessionManager({
    home: app.getPath('home'),
    forks: sessionForks ?? undefined,
    workspaceScope: workspaceScope ?? undefined,
    forkFolder: async (parent, cwd, title, createNew) => {
      if (!worktrees || archived?.get(parent)) throw Error('FORK_SESSION')
      return worktrees.forkFolder(parent, cwd, title, createNew)
    },
    acp: client,
    bridge,
    queue,
    nodeExecPath: process.execPath,
    mcpScriptPath: mcpScriptPath(),
    configStore: sessionConfig ?? undefined,
    plugins: featureService ?? undefined,
    dev: {
      tools: [...DEV_TOOLS, ...WORK_TOOLS, BUILTIN_SKILL_TOOL, EXTENSION_TOOL],
      model: async (id, name, args, full, valid) => {
        if (name === EXTENSION_TOOL.name) {
          const cli = extensionCli
          if (!cli || !extensions || !managedMcp || !mcpRuntime || !manager || !valid())
            throw Error('EXT_BUSY')
          return manageExtension(
            {
              extensions,
              store: managedMcp,
              runtime: mcpRuntime,
              sessions: manager,
              confirm: confirmExtension,
              request: (url, options) => net.fetch(url, options),
              change: changeManagedMcp,
              changed: () => {
                cli.clearCache()
                if (mainWindow && !mainWindow.isDestroyed())
                  mainWindow.webContents.send(IPC.host, { type: 'extensions-changed' })
              },
              nativeNames: (cwd) => cli.workspaceMcpNames(cwd),
              plugins: async () => {
                const result = await cli.run('plugins', { force: true })
                if (!result.ok || !Array.isArray(result.data)) throw Error('EXT_PLUGIN')
                return result.data as AgyPluginInfo[]
              }
            },
            id,
            args,
            valid
          )
        }
        return name === 'skill_builtin' && extensions && valid()
          ? extensions.builtin(args)
          : name.startsWith('work_') && work
            ? work.model(id, name, args, valid)
            : devWorkspace.model(id, name, args, full, valid)
      }
    },
    mcp: managedMcp ?? undefined,
    bindMcp: (key, cwd, spec) => {
      if (!mcpRuntime || !bridge) throw new Error('MCP_CONNECT')
      return mcpRuntime.bind(bridge, key, cwd, spec, process.execPath, mcpScriptPath())
    },
    usageLog: usageLog ?? undefined,
    attachmentsDir: join(app.getPath('userData'), 'attachments'),
    onLoadStart: (id) => git?.beginLoad(id),
    onLoadEnd: (id) => git?.endLoad(id),
    onTier: (tier) => host?.recordTier(tier),
    onCatalog: (update) => host?.recordCatalog(update),
    catalog: {
      // Directory listing only (ids from file names); conversation contents are never read.
      list: (raw) =>
        annotateSessions(
          classifySessions(raw, {
            desktopIds: readConversationIds(
              join(app.getPath('home'), '.gemini', 'antigravity', 'conversations')
            ),
            ownIds: ownSessions?.ids() ?? new Set(),
            agyHome
          }),
          {
            archived: archived?.all() ?? new Map(),
            worktreeOf: (c) => worktreeStore?.byCwd(c, { includeRemoved: true })
          }
        ),
      recordOwn: (id) => ownSessions?.add(id)
    }
  })
  m.on('event', forward)
  m.on('event', (e) => {
    if (e.type === 'host' && e.event.kind === 'turn_end') devWorkspace.afterTurn(e.sessionId)
  })
  m.on('event', (e) => git?.onManagerEvent(e))
  client.on('update', (sid, update) => {
    if (acp === client) host?.onAcpUpdate(sid, update)
  })
  acp = client
  manager = m
}

/** One restart at a time: a second click joins the one in flight instead of spawning another agy. */
function restartAgent(): Promise<void> {
  if (restarting) return restarting
  agentReady = doRestart()
  restarting = agentReady.finally(() => {
    restarting = null
  })
  return restarting
}

async function doRestart(): Promise<void> {
  const found = await locateAgy()
  const old = acp
  const oldManager = manager
  work?.interrupt()
  activityService?.resetAgent()
  attention.resetAgent()
  host?.resetAgent()
  acp = null
  manager = null
  broadcastLoaded()
  oldManager?.removeAllListeners('event')
  oldManager?.dispose() // unregisters its agyhost sessions from the bridge
  old?.dispose()
  agyPath = found.path
  agyCli?.setAgyPath(found.path)
  agyCli?.clearCache()
  extensions?.setAgyPath(found.path)
  await startAgent()
  await upgradeWatcher?.recordActive(found)
  host?.recordActiveAgyVersion(found.version)
  void host?.probeCatalog()
  void host?.syncAccountQuotaFromCli()
}

async function boot(settings: AppSettingsStore): Promise<void> {
  const found = await locateAgy() // AGY_PATH override or semver-gated scan; throws with paths + versions
  agyPath = found.path
  agyHome = join(app.getPath('userData'), 'agy-home')
  mkdirSync(agyHome, { recursive: true })
  ownSessions = new OwnSessions(join(app.getPath('userData'), 'own-sessions.json'))
  sessionForks = new SessionForks(join(app.getPath('userData'), 'session-forks'))
  sessionConfig = new SessionConfigStore(join(app.getPath('userData'), 'session-config.json'))
  workspaceScope = new WorkspaceScopeStore(join(app.getPath('userData'), 'workspace-scope.json'))
  usageLog = new UsageLog(join(app.getPath('userData'), 'usage-log.jsonl'))
  try {
    ownSessions.adopt([
      ...usageLog.sessionIds(),
      ...sessionConfig.ids(),
      ...sessionForks.ids(),
      ...workspaceScope.ids()
    ])
  } catch {
    /* only affects which older sessions the sidebar lists */
  }
  const usageSnapshots = new UsageSnapshots(join(app.getPath('userData'), 'usage-snapshots.jsonl'))
  const cli = new AgyCli({ agyPath: found.path, cwd: agyHome })
  extensionCli = cli
  agyCli = cli
  host = new HostServices({
    settings,
    cli,
    broadcast: (e) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.host, e)
      if (e.type === 'settings') {
        syncTray()
        syncWindowColors()
      }
    },
    applyTheme,
    usageLog,
    usageSnapshots,
    acp: () => acp,
    probeCwd: agyHome,
    openExternal: (url) => shell.openExternal(url),
    authSettingsFile: join(app.getPath('home'), '.gemini', 'settings.json'),
    appInfo: () => ({ appVersion: app.getVersion(), agyPath: agyPath ?? '' }),
    attachmentsDir: join(app.getPath('userData'), 'attachments'),
    openLoginWindow: () => {
      if (!agyPath) throw new Error('agy is not initialized')
      return openLoginWindow({ agyPath, cwd: agyHome })
    },
    restartAgent: () => restartAgent(),
    focusApp: () => {
      if (!mainWindow || mainWindow.isDestroyed()) return
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.show()
      mainWindow.focus()
    }
  })
  upgradeWatcher = new AgyUpgradeWatcher({
    isIdle: () => (manager ? manager.isIdle() : true) && !work?.hasActiveRuns(),
    isRestarting: () => restarting !== null,
    reload: () => restartAgent(),
    onUpgrade: (upgrade) => host?.setUpgradeAvailable(upgrade)
  })
  await upgradeWatcher.recordActive(found)
  host.recordActiveAgyVersion(found.version)
  extensions = new Extensions({
    agy: found.path,
    home: app.getPath('home'),
    cwd: agyHome,
    project: (id) => manager?.cwdOf(id) ?? null,
    trash: (path) => shell.trashItem(path),
    pick: async () => {
      if (!mainWindow) return null
      const selection = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'] })
      return selection.canceled ? null : (selection.filePaths[0] ?? null)
    },
    confirm: confirmExtension
  })
  managedMcp = new McpStore({
    path: join(app.getPath('userData'), 'mcp-servers.json'),
    storage: safeStorage,
    env: process.env,
    fallbackEnv: process.platform === 'win32' ? windowsUserEnv : undefined,
    executable: (path) => {
      try {
        return statSync(path).isFile()
      } catch {
        return false
      }
    },
    globalNames: async (cwd) => {
      const [list, local] = await Promise.all([
        cli.run('mcp', { force: true }),
        cwd ? cli.workspaceMcpNames(cwd) : []
      ])
      if (!list.ok || !Array.isArray(list.data)) throw new Error('MCP_LIST')
      return [...list.data.map((s) => s.name), ...local]
    },
    confirm: async (server, inspect) => {
      if (!mainWindow || mainWindow.isDestroyed()) return false
      const zh = uiLang() === 'zh'
      const detail = [
        server.transport === 'http'
          ? zh
            ? '将向此地址发送 MCP 请求，可能包含工具参数和授权信息。'
            : 'MCP requests to this address can include tool arguments and credentials.'
          : zh
            ? '挂载时应用可在本机运行此程序。它可能在工具审批前访问文件和网络。'
            : 'When mounted, agy can run this program locally. It may access files and the network before tool approval.',
        server.command,
        JSON.stringify(server.args),
        server.auth ?? 'stdio',
        (server.disabledTools ?? []).join(', '),
        (zh ? '环境变量名　' : 'Environment names · ') + (server.env.join(', ') || '—'),
        ...(inspect
          ? [
              zh
                ? '确认后将连接检测服务，并在本轮结束后挂载到当前会话。'
                : 'Connect to inspect this server and mount in this session after the turn.'
            ]
          : []),
        server.defaultOn
          ? zh
            ? '新会话默认挂载。'
            : 'Mount by default in new sessions.'
          : zh
            ? '仅在选中的会话挂载。'
            : 'Mount only in selected sessions.'
      ].join('\n\n')
      const { response } = await dialog.showMessageBox(mainWindow, {
        type: 'warning',
        message: zh ? '允许启动 ' + server.id + '？' : 'Allow launching ' + server.id + '?',
        detail,
        buttons: zh ? ['取消', '允许启动'] : ['Cancel', 'Allow launch'],
        defaultId: 0,
        cancelId: 0
      })
      return response === 1
    }
  })
  mcpRuntime = new McpRuntime(
    managedMcp,
    {
      dir: join(app.getPath('userData'), 'mcp-auth'),
      storage: safeStorage,
      open: async (url) => {
        if (!(await confirmExtension('authorize', new URL(url).origin))) throw new Error('MCP_AUTH')
        await shell.openExternal(url)
      }
    },
    agyHome,
    confirmExtension
  )
  worktreeStore = new WorktreeStore(join(app.getPath('userData'), 'worktrees.json'))
  worktrees = new WorktreeService({
    store: worktreeStore,
    settings: () => {
      const g = settings.get().git
      return { branchPrefix: g.branchPrefix, worktreeRoot: g.worktreeRoot }
    },
    emptyHooksDir: join(app.getPath('userData'), 'empty-hooks'),
    broadcast: (e) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.host, e)
    },
    archivedAt: (id) => archived?.get(id),
    isOpen: (id) => manager?.isLoaded(id) === true,
    loadedCwds: () => manager?.loadedCwds() ?? []
  })
  git = new GitService({
    file: join(app.getPath('userData'), 'session-git.json'),
    broadcast: (e) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.host, e)
    },
    worktrees: worktreeStore,
    shell: {
      showItemInFolder: (p) => shell.showItemInFolder(p),
      openPath: (p) => shell.openPath(p)
    },
    openExternal: (u) => shell.openExternal(u)
  })
  archived = new ArchivedSessions(join(app.getPath('userData'), 'archived-sessions.json'))
  archive = new SessionArchive({
    store: archived,
    broadcast: (e) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.host, e)
    },
    manager: () => manager,
    worktrees
  })
  pluginHost = new PluginHost({
    plugins: mainPlugins,
    dataDir: join(app.getPath('userData'), 'plugins'),
    isEnabled: (id) => settings.get().plugins[id]?.enabled !== false,
    broadcast: (pluginId, event, data) => {
      if (mainWindow && !mainWindow.isDestroyed())
        mainWindow.webContents.send(IPC.host, { type: 'plugin', pluginId, event, data })
    },
    send: async (id, text) => {
      if (!manager) throw new Error('agent not running')
      return manager.send(id, text)
    },
    appWindow: () => mainWindow,
    sessionCwd: (id) => manager?.cwdOf(id) ?? null,
    log: (msg) => console.warn(`[plugins] ${msg}`)
  })
  featureService = new FeatureService({
    host: pluginHost,
    store: new SessionFeatureStore(join(app.getPath('userData'), 'session-features.json'))
  })
  // Started right away; the renderer's plugin calls and the first session wait on pluginsReady.
  pluginsReady = pluginHost
    .start()
    .catch((e) => console.warn(`[plugins] start failed: ${e instanceof Error ? e.message : e}`))
    .then(() => {
      // A renderer that already read the (still empty) plugin state reads it again.
      if (mainWindow && !mainWindow.isDestroyed())
        mainWindow.webContents.send(IPC.host, { type: 'plugins' })
    })
  queue = new PromptQueue(join(app.getPath('userData'), 'queue.json'))
  queue.load()
  activityService = new ActivityService({
    home: app.getPath('home'),
    clearFilePath: join(app.getPath('userData'), 'activity-watermarks.json'),
    emit: (e) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.host, e)
    },
    workRuns: (id) => work?.activityRuns(id) ?? [],
    devServers: (id) => devWorkspace.servers(id)
  })
  bridge = new HostBridgeServer((hostKey, tool, args) => {
    if (!manager) return Promise.reject(new Error('agent not running'))
    return manager.handleBridgeCall(hostKey, tool, args)
  })
  await bridge.start()
  await pluginsReady // before the first session: its features are injected at session start
  await startAgent()
  try {
    work = new WorkService(
      {
        home: app.getPath('home'),
        cli: () => agyPath ?? undefined,
        restore: async (id) => {
          if (!archive) throw Error('WORK_SESSION')
          await archive.unarchiveSession(id)
        },
        canDelete: (id) =>
          !!archived?.get(id) && !!ownSessions?.ids().has(id) && !devWorkspace.running(id),
        deleted: (id) => {
          sessionForks?.remove(id)
          workspaceScope?.removeSession(id)
          archived?.delete(id)
          titles.delete(id)
          attention.forgetSession(id)
          activityService?.forgetSession(id)
          host?.forgetSession(
            id,
            manager?.workspaceRoots(id) ?? [],
            manager?.activeWorkspaceRoots(id) ?? []
          )
          if (mainWindow && !mainWindow.isDestroyed())
            mainWindow.webContents.send(IPC.host, { type: 'sessions' })
        },
        manager: () => manager,
        git,
        emit: (e) => {
          if (e.type === 'work-open') {
            git?.noteSession(e.init.sessionId, e.cwd)
            try {
              worktrees?.touch(e.cwd, undefined, e.init.sessionId)
            } catch {
              /* session still available */
            }
            broadcastLoaded()
          }
          if (e.type === 'work-title') titles.set(e.sessionId, e.title)
          if (e.type === 'work-change') activityService?.notifyChange(e.sessionId)
          if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.host, e)
        },
        confirm: confirmWork,
        archived: (id) => !!archived?.get(id),
        title: (id) => titles.get(id),
        archive: async (id) => {
          if (!archive || devWorkspace.running(id)) return false
          const roots = manager?.workspaceRoots(id) ?? []
          const result = await archive.archiveSession(id)
          if (result.ok) {
            attention.forgetSession(id)
            activityService?.forgetSession(id)
            host?.forgetSession(id, roots, manager?.activeWorkspaceRoots(id) ?? [])
            devWorkspace.dispose(id)
          }
          return result.ok
        }
      },
      join(app.getPath('userData'), 'local-schedules.json')
    )
    work.start()
  } catch {
    console.warn('Could not load local schedules')
  }
  worktrees.start()
  // Warm utility session (Runtime Catalog + fast /usage), coordinated JSON mapping refresh, and credits; never blocks startup.
  void host.probeCatalog()
  void host.syncAccountQuotaFromCli()
  void host.agyCli('credits')
}

function errorPage(message: string): string {
  const esc = (s: string): string =>
    s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
  // Shown before the renderer (and its language switch) exists: follow the system language.
  const zh = app.getLocale().toLowerCase().startsWith('zh')
  const override = process.env.AGY_PATH?.trim()
  const checked = candidateAgyPaths()
    .map((p) => `<code>${esc(p)}</code>`)
    .join(zh ? '、' : ', ')
  const heading = zh ? '无法启动 agy' : 'Cannot start agy'
  const expected = override
    ? zh
      ? `已设置 AGY_PATH：<code>${esc(override)}</code>，需要版本 &ge; ${MIN_AGY_VERSION}（未回退到其他路径）。`
      : `AGY_PATH is set to <code>${esc(override)}</code>, requiring version &ge; ${MIN_AGY_VERSION} (no fallback to other paths).`
    : zh
      ? `已检查位置：${checked || '（无）'}，需要版本 &ge; ${MIN_AGY_VERSION}（可设置环境变量 AGY_PATH 指定其他路径）。`
      : `Checked: ${checked || '(none)'}, requiring version &ge; ${MIN_AGY_VERSION} (or set AGY_PATH to override).`
  return `<!doctype html><meta charset="utf-8"><title>Antigravity Desktop</title>
<body style="font:14px system-ui,'Microsoft YaHei UI';padding:32px;background:#1e1e1e;color:#ddd">
<h2>${heading}</h2><p>${esc(message)}</p>
<p>${expected}</p></body>`
}

/** Plugin on/off: the setting, then the plugin itself, then the sessions that use its features. */
async function setPluginEnabled(id: unknown, on: unknown): Promise<void> {
  if (typeof id !== 'string' || typeof on !== 'boolean') throw new Error('Invalid arguments')
  if (!host || !pluginHost || !featureService) throw new Error('Not ready')
  if (!pluginHost.list().some((p) => p.id === id)) throw new Error(`unknown plugin: ${id}`)
  host.updateSettings({ plugins: { [id]: { enabled: on } } })
  await pluginHost.setEnabled(id, on)
  if (mainWindow && !mainWindow.isDestroyed())
    mainWindow.webContents.send(IPC.host, { type: 'plugins' })
  const service = featureService
  // Not awaited: the switch is done; sessions that fail to reload show it themselves.
  pluginReloads = pluginReloads
    .then(() => (manager ? service.reloadAll(manager.loadedIds(), manager) : undefined))
    .catch(() => {})
}

async function changeManagedMcp(
  action: McpChange,
  agent?: Parameters<McpStore['change']>[1]
): Promise<McpChangeResult> {
  if (!managedMcp) throw Error('MCP_STORAGE')
  if (!action || typeof action !== 'object') throw new Error('MCP_ID')
  const previous = managedMcp
    .list()
    .find((x) => x.id === (action.kind === 'save' ? action.draft?.id : action.id))
  const detach = await managedMcp.change(action, agent)
  if (detach === false) return 'cancelled'
  const result = detach && manager ? await manager.detachMcp(detach) : 'saved'
  if (previous && action.kind !== 'enable') mcpRuntime?.forget(previous)
  if (mainWindow && !mainWindow.isDestroyed())
    mainWindow.webContents.send(IPC.host, { type: 'mcp' })
  return result
}

async function confirmExtension(action: string, target: string): Promise<boolean> {
  if (!mainWindow || mainWindow.isDestroyed()) return false
  const zh = uiLang() === 'zh'
  const labels: Record<string, string> = {
    create: '创建技能',
    edit: '修改技能',
    remove: '移到回收站',
    toggle: '切换技能状态',
    importSkill: '导入技能',
    downloadSkill: '从 GitHub 下载技能以检查内容？',
    readSkill: '允许将技能说明发给当前会话的模型？',
    replaceMcp: '替换已有 MCP 配置并从已挂载会话断开？',
    disableMcp: '在所有会话停用 MCP？',
    removeMcp: '删除 MCP 配置并断开所有会话？',
    mcp_mount: '在当前会话挂载 MCP？',
    mcp_unmount: '从当前会话卸载 MCP？',
    reloadExtensions: '重新加载当前会话的扩展？',
    'plugin.install': '安装插件',
    'plugin.import': '导入插件',
    'plugin.enable': '启用插件',
    'plugin.disable': '停用插件',
    'plugin.uninstall': '卸载插件',
    'plugin.validate': '校验插件',
    authorize: '授权远程服务',
    forget: '清除本地授权',
    inspect: '连接并检测服务',
    resource: '读取资源',
    mcpAppCall: '允许交互应用调用同一服务上的工具？',
    mcpAppNetwork: '允许此应用访问下列网络来源？这些来源可能接收应用数据。',
    mcpAppNew: '允许应用在当前项目新建后台会话并发送以下消息？',
    mcpAppMessage: '允许应用向当前会话发送以下消息？',
    mcpAppContext: '把下列应用内容附加到下一条消息？',
    mcpAppFile: '在右侧打开工作区文件？',
    mcpAppLink: '在外部浏览器中打开链接？',
    prompt: '获取提示词'
  }
  const result = await dialog.showMessageBox(mainWindow, {
    type: 'warning',
    message: zh ? (labels[action] ?? action) : action,
    detail:
      target +
      '\n\n' +
      (zh
        ? '请核对目标与来源。扩展可能读取文件、执行代码或连接网络。'
        : 'Check the source and target. Extensions may read files, run code or contact remote services.'),
    buttons: zh ? ['取消', '确认'] : ['Cancel', 'Confirm'],
    defaultId: 0,
    cancelId: 0
  })
  return result.response === 1
}

async function authorizeActivitySession(sid: unknown): Promise<string> {
  if (typeof sid !== 'string' || !UUID_RE.test(sid)) throw Error('ACTIVITY_SESSION')
  if (!activityService || restarting) await agentReady.catch(() => {})
  if (
    manager?.isLoaded(sid) ||
    ownSessions?.ids().has(sid) ||
    (manager && (await manager.listSessions().catch(() => [])).some((s) => s.sessionId === sid))
  ) {
    return sid
  }
  throw Error('ACTIVITY_SESSION')
}

async function authorizeNonArchivedSession(sid: unknown, errorCode: string): Promise<string> {
  if (typeof sid !== 'string' || !UUID_RE.test(sid)) throw Error(errorCode)
  if (!archived || restarting) await agentReady.catch(() => {})
  if (archived?.get(sid)) throw Error(errorCode)
  if (ownSessions?.ids().has(sid) || manager?.isLoaded(sid)) return sid
  if (!manager) await agentReady.catch(() => {})
  if (archived?.get(sid)) throw Error(errorCode)
  if (
    manager?.isLoaded(sid) ||
    ownSessions?.ids().has(sid) ||
    (manager && (await manager.listSessions().catch(() => [])).some((s) => s.sessionId === sid))
  ) {
    return sid
  }
  throw Error(errorCode)
}

async function dispatch(method: string, args: unknown[]): Promise<unknown> {
  if (method === 'sessionSnapshot') {
    const sid = await authorizeNonArchivedSession(args[0], 'SNAPSHOT_SESSION')
    return readTranscriptSnapshot(app.getPath('home'), sid)
  }
  if (method === 'work') {
    if (!work) await agentReady
    if (!work || typeof args[0] !== 'string') throw Error('WORK_OFFLINE')
    return work.act(args[0], args[1] as WorkAction)
  }
  if (method === 'activityList') {
    const sid = await authorizeActivitySession(args[0])
    if (!activityService)
      return { sessionId: sid, running: [], completed: [], updatedAt: Date.now() }
    return activityService.list(sid)
  }
  if (method === 'activityDetail') {
    const itemId = args[1]
    if (!isValidActivityItemId(itemId)) throw Error('ACTIVITY_INPUT')
    const sid = await authorizeActivitySession(args[0])
    if (!activityService) return null
    return activityService.detail(sid, itemId)
  }
  if (method === 'activityWatch') {
    const rawSid = args[0]
    if (rawSid === null) {
      if (!activityService) await agentReady.catch(() => {})
      await activityService?.watch(null)
      return undefined
    }
    const sid = await authorizeActivitySession(rawSid)
    await activityService?.watch(sid)
    return undefined
  }
  if (method === 'activityClear') {
    const itemId = args[1]
    if (itemId !== undefined && !isValidActivityItemId(itemId)) throw Error('ACTIVITY_INPUT')
    const sid = await authorizeActivitySession(args[0])
    if (!activityService)
      return { sessionId: sid, running: [], completed: [], updatedAt: Date.now() }
    return activityService.clear(sid, itemId)
  }
  if (method === 'dev') {
    if (typeof args[0] !== 'string') throw Error('DEV_SESSION')
    return devWorkspace.act(args[0], args[1] as DevAction)
  }
  if (method === 'mcpApp') {
    if (!manager || !mcpRuntime || typeof args[0] !== 'string') throw Error('MCP_APP_DENIED')
    const { parent, allowed } = manager.appMount(args[0])
    const owner = args[0]
    return mcpRuntime.app(parent, args[1] as McpAppAction, widgets, allowed, {
      link: (url) => shell.openExternal(url),
      file: async (url) => {
        const path = await previewPathInfo(manager?.cwdOf(owner), appFilePath(url))
        if (path.kind !== 'file') throw Error('MCP_APP_DENIED')
        return path.path
      },
      message: async (text, fresh, valid) => {
        if (!work) throw Error('MCP_APP_DENIED')
        return work.appMessage(owner, text, fresh, valid)
      }
    })
  }
  if (method === 'inspectMcp') {
    if (!mcpRuntime) await agentReady
    if (!mcpRuntime) throw new Error('MCP_CONNECT')
    return mcpRuntime.inspect(args[0] as InspectAction)
  }
  if (method === 'extension') {
    if (!extensions) await agentReady
    if (!extensions) throw new Error('EXT_BUSY')
    const action = args[0] as ExtensionAction
    if (action?.kind === 'reload') {
      if (typeof action.sessionId !== 'string' || !manager?.isLoaded(action.sessionId))
        throw new Error('MCP_ID')
      return { reload: await manager.refreshExtensions(action.sessionId) }
    }
    return extensions.execute(action)
  }
  if (method === 'managedMcp' || method === 'changeMcp') {
    if (!managedMcp) await agentReady.catch(() => {})
    if (!managedMcp) throw new Error('MCP_STORAGE')
    if (method === 'managedMcp') return managedMcp.list()
    const action = args[0] as McpChange
    return changeManagedMcp(action)
  }
  if (
    method === 'widgetPreview' ||
    method === 'previewFile' ||
    method === 'previewPathInfo' ||
    method === 'explorePath'
  ) {
    const [id, path] = args
    if (typeof id !== 'string' || !id) {
      if (method === 'explorePath') throw new Error('denied')
      return { kind: 'error', reason: 'denied' }
    }
    const cwd = manager?.cwdOf(id)
    const session = { id, home: app.getPath('home') }
    if (method === 'widgetPreview') return widgets.open(cwd, path, session)
    if (method === 'previewPathInfo') return previewPathInfo(cwd, path, session)
    if (method === 'explorePath') return explorePath(shell, cwd, path, session)
    return previewFile(cwd, path, session)
  }
  if (method === 'restartAgent') return restartAgent()
  if (method === 'pickFolder') {
    const r = mainWindow
      ? await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'] })
      : await dialog.showOpenDialog({ properties: ['openDirectory'] })
    return r.canceled || r.filePaths.length === 0 ? null : r.filePaths[0]
  }
  if (method === 'pickFiles') {
    const opts = {
      properties: ['openFile', 'multiSelections'] as ('openFile' | 'multiSelections')[]
    }
    const r = mainWindow
      ? await dialog.showOpenDialog(mainWindow, opts)
      : await dialog.showOpenDialog(opts)
    return r.canceled ? [] : r.filePaths
  }
  if (method === 'updateSettings' && typeof args[0] === 'object' && args[0] !== null) {
    // Plugin on/off goes through setPluginEnabled, which also starts / stops the plugin.
    // Quota cache and utility session ID are host-owned and never writable from the renderer.
    const patch = { ...(args[0] as Record<string, unknown>) }
    delete patch.plugins
    delete patch.lastQuota
    delete patch.quotaProbeSessionId
    args = [patch]
  }
  if (method === 'searchFiles') {
    const [cwd, query, extra] = args
    if (typeof cwd !== 'string' || typeof query !== 'string') throw Error('WORKSPACE_DIR_INVALID')
    if (
      extra !== undefined &&
      (!Array.isArray(extra) ||
        extra.length > MAX_ADDITIONAL_DIRS ||
        !extra.every((d): d is string => typeof d === 'string'))
    )
      throw Error('WORKSPACE_DIR_INVALID')
  }
  if (isHostMethod(method)) {
    if (!host) await agentReady.catch(() => {}) // created early in boot
    if (!host) throw new Error('Not ready')
    const h = host as unknown as Record<string, (...a: unknown[]) => unknown>
    return h[method](...args)
  }
  if (isGitMethod(method)) {
    if (!git) await agentReady.catch(() => {}) // created early in boot
    if (!git) throw new Error('Not ready')
    const g = git as unknown as Record<string, (...a: unknown[]) => unknown>
    return g[method](...args)
  }
  if (isWorktreeMethod(method)) {
    if (!worktrees) await agentReady.catch(() => {}) // created early in boot
    if (!worktrees) throw new Error('Not ready')
    const w = worktrees as unknown as Record<string, (...a: unknown[]) => unknown>
    return w[method](...args)
  }
  if (isArchiveMethod(method)) {
    if (!archive) await agentReady.catch(() => {}) // created early in boot
    if (!archive) throw new Error('Not ready')
    const a = archive as unknown as Record<string, (...a: unknown[]) => unknown>
    const sid = method === 'archiveSession' && typeof args[0] === 'string' ? args[0] : null
    const roots = sid ? (manager?.workspaceRoots(sid) ?? []) : []
    const result = await a[method](...args)
    if (sid && (result as { ok?: boolean })?.ok) {
      attention.forgetSession(sid)
      activityService?.forgetSession(sid)
      host?.forgetSession(sid, roots, manager?.activeWorkspaceRoots(sid) ?? [])
      devWorkspace.dispose(sid)
    }
    return result
  }
  if (
    method === 'pluginList' ||
    method === 'setPluginEnabled' ||
    method === 'pluginCall' ||
    method === 'sessionFeatures'
  ) {
    if (!pluginHost) await agentReady.catch(() => {}) // created early in boot
    if (!pluginHost || !featureService) throw new Error('Not ready')
    await pluginsReady
    if (method === 'pluginList') return pluginHost.list() satisfies PluginInfo[]
    if (method === 'setPluginEnabled') return setPluginEnabled(args[0], args[1])
    if (method === 'pluginCall') {
      if (typeof args[0] !== 'string' || typeof args[1] !== 'string')
        throw new Error('Invalid arguments')
      return pluginHost.call(args[0], args[1], args.slice(2))
    }
    const sessionId = args[0]
    if (sessionId !== null && typeof sessionId !== 'string') throw new Error('Invalid arguments')
    return featureService.list(sessionId) satisfies SessionFeatureInfo[]
  }
  await agentReady
  await pluginsReady // newSession and setSessionFeature read the active plugins' features
  if (!manager) throw new Error('Agent is not running')
  if (method === 'sessionMcp' || method === 'setSessionMcp') {
    const [sid, id, on] = args
    if (typeof sid !== 'string') throw new Error('MCP_ID')
    if (method === 'sessionMcp') return manager.sessionMcp(sid)
    if (typeof id !== 'string' || typeof on !== 'boolean') throw new Error('MCP_ID')
    return manager.setSessionMcp(sid, id, on)
  }
  if (method === 'setSessionFeature') {
    if (!featureService) throw new Error('Not ready')
    const [sessionId, key, on] = args
    if (typeof sessionId !== 'string' || typeof key !== 'string' || typeof on !== 'boolean')
      throw new Error('Invalid arguments')
    return featureService.setSessionFeature(sessionId, key, on, manager)
  }
  if (method === 'changeConversation') {
    const id = args[0]
    if (
      !work ||
      typeof id !== 'string' ||
      (!manager.isLoaded(id) && !(await manager.listSessions()).some((s) => s.sessionId === id))
    )
      throw Error('WORK_SESSION')
    const labels = work.labels.change(id, args[1])
    if (mainWindow && !mainWindow.isDestroyed())
      mainWindow.webContents.send(IPC.host, { type: 'sessions' })
    return labels
  }
  if (method === 'listSessions') {
    const sessions = await manager.listSessions()
    return sessions.map((s) => ({ ...s, labels: work?.labels.get(s.sessionId) }))
  }
  if (method === 'setAdditionalDirectories') {
    const sid = await authorizeNonArchivedSession(args[0], 'WORKSPACE_SCOPE_SESSION')
    const dirs = args[1]
    if (
      !Array.isArray(dirs) ||
      dirs.length > MAX_ADDITIONAL_DIRS ||
      !dirs.every((d): d is string => typeof d === 'string')
    )
      throw Error('WORKSPACE_DIR_INVALID')
    return manager.setAdditionalDirectories(sid, dirs)
  }
  if (method === 'loadedIds') return manager.loadedIds()
  if (method === 'closeSession') {
    const sid = args[0]
    if (
      typeof sid !== 'string' ||
      !sid ||
      !UUID_RE.test(sid) ||
      archived?.get(sid) ||
      !manager.isLoaded(sid)
    )
      throw Error('SESSION_ID')
    if (manager.isRunning(sid)) throw Error('SESSION_RUNNING')
    if (manager.hasPendingAttention(sid)) throw Error('SESSION_NEEDS_ATTENTION')
    const roots = manager.workspaceRoots(sid)
    const activeRoots = manager.activeWorkspaceRoots(sid)
    await manager.closeSession(sid)
    attention.forgetSession(sid)
    activityService?.forgetSession(sid)
    host?.forgetSession(sid, roots, activeRoots)
    devWorkspace.dispose(sid)
    broadcastLoaded()
    return
  }
  if (method === 'forkSession') {
    const parent = await authorizeNonArchivedSession(args[0], 'FORK_SESSION')
    const turn = args[1]
    const name = args[2]
    const rawOpts = args[3]
    if (
      (turn !== null && (typeof turn !== 'number' || !Number.isSafeInteger(turn) || turn < 1)) ||
      typeof name !== 'string'
    )
      throw Error('FORK_INPUT')
    let opts: { mode?: 'auto' | 'excerpt'; worktree?: boolean } | undefined
    if (rawOpts !== undefined) {
      if (typeof rawOpts !== 'object' || rawOpts === null || Array.isArray(rawOpts))
        throw Error('FORK_INPUT')
      const o = rawOpts as Record<string, unknown>
      if (o.mode !== undefined && o.mode !== 'auto' && o.mode !== 'excerpt')
        throw Error('FORK_INPUT')
      if (o.worktree !== undefined && typeof o.worktree !== 'boolean') throw Error('FORK_INPUT')
      opts = {
        ...(o.mode !== undefined ? { mode: o.mode } : {}),
        ...(o.worktree !== undefined ? { worktree: o.worktree } : {})
      }
    }
    const branch = await manager.forkSession(parent, turn, name, opts)
    const id = branch.init.sessionId
    git?.noteSession(id, branch.cwd)
    titles.set(id, name.trim())
    try {
      worktrees?.touch(branch.cwd, undefined, id)
    } catch {
      /* the branch was saved even if lastOpenedAt could not be updated */
    }
    if (mainWindow && !mainWindow.isDestroyed())
      mainWindow.webContents.send(IPC.host, { type: 'sessions' })
    broadcastLoaded()
    return branch
  }
  if (method === 'newSession') {
    await upgradeWatcher?.check().catch(() => {})
    await agentReady
    if (!manager) throw new Error('Agent is not running')
    const rawDirs = args[2]
    if (
      rawDirs !== undefined &&
      (!Array.isArray(rawDirs) ||
        rawDirs.length > MAX_ADDITIONAL_DIRS ||
        !rawDirs.every((d): d is string => typeof d === 'string'))
    )
      throw Error('WORKSPACE_DIR_INVALID')
    args = [args[0], sanitizeFeatures(args[1]), undefined, rawDirs]
  }
  const m = manager as unknown as Record<string, (...a: unknown[]) => unknown>
  if (method === 'send') {
    if (args[3] !== undefined && typeof args[3] !== 'boolean') {
      throw Error('Invalid arguments')
    }
    if (args[2] !== undefined) {
      const sid = typeof args[0] === 'string' ? args[0] : ''
      const cwd = sid ? manager.cwdOf(sid) : null
      if (!Array.isArray(args[2]) || args[2].length > 50) {
        throw Error('Invalid attachments')
      }
      for (const raw of args[2]) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
          throw Error('Invalid attachments')
        }
        const item = raw as Record<string, unknown>
        if (
          typeof item.path !== 'string' ||
          !item.path ||
          /[\0\r\n]/.test(item.path) ||
          typeof item.name !== 'string' ||
          !item.name ||
          /[\0\r\n]/.test(item.name)
        ) {
          throw Error('Invalid attachments')
        }
        if (isSensitivePath(item.path, cwd)) {
          throw Error('Sensitive attachment path')
        }
        if (item.kind === 'image' || item.kind === 'audio') {
          if (typeof item.mimeType !== 'string' || !isAllowedInlineMime(item.kind, item.mimeType)) {
            throw Error('Invalid attachment mimeType')
          }
        } else if (item.kind !== 'file') {
          throw Error('Invalid attachments')
        }
      }
    }
  }
  if (method === 'resumeSession') {
    const sid = await authorizeNonArchivedSession(args[0], 'RESUME_SESSION')
    const cwd = args[1]
    if (typeof cwd !== 'string') throw Error('RESUME_INPUT')
    worktrees?.assertNotRemoving(sid, cwd)
    const init = await manager.resumeSession(sid, cwd)
    git?.noteSession(sid, cwd)
    try {
      worktrees?.touch(cwd, undefined, sid)
    } catch {
      /* a failed lastOpenedAt write must not fail the session */
    }
    broadcastLoaded()
    return init
  }
  if (method === 'loadSession' && typeof args[0] === 'string')
    worktrees?.assertNotRemoving(args[0], typeof args[1] === 'string' ? args[1] : undefined)
  // SessionManager owns onLoadStart/onLoadEnd inside doAttachSession for all load/recovery paths.
  const result = await m[method](...args)
  if ((method === 'newSession' || method === 'loadSession') && args.length > 0) {
    const sessionId = method === 'newSession' ? (result as SessionInit).sessionId : args[0]
    const cwd = method === 'newSession' ? args[0] : args[1]
    if (typeof sessionId === 'string' && typeof cwd === 'string') {
      git?.noteSession(sessionId, cwd)
      try {
        worktrees?.touch(cwd, undefined, sessionId)
      } catch {
        /* a failed lastOpenedAt write must not fail the session */
      }
    }
    broadcastLoaded()
  }
  return result
}

const savedLook = (): Look => appSettings?.get().appearance.look ?? 'sky'

function currentColors(): WindowColors {
  return windowColors(savedLook(), nativeTheme.shouldUseDarkColors)
}

/** Caption-button colours that match the renderer's title bar. */
function titleBarColors(): { color: string; symbolColor: string; height: number } {
  const { titleBar, symbol } = currentColors()
  return { color: titleBar, symbolColor: symbol, height: 40 }
}

/**
 * The page's 1.6 s change between Starry night and Dawn (theme-switch.ts). Meanwhile the bar
 * behind the caption buttons is see-through, so it changes with the page, and the symbols flip
 * half-way. It is solid otherwise: a see-through bar now and then draws a frame without symbols.
 */
const SYMBOLS_FLIP_MS = 850
/** Long enough for a change that is turned back near its end. */
const CHANGE_OVER_MS = 3400
let change: { flipAt: number; endAt: number; back: boolean } | undefined
let captionTimer: ReturnType<typeof setTimeout> | undefined
let painted: { look: Look; symbol: string } | undefined

function paintCaption(): void {
  clearTimeout(captionTimer)
  if (!mainWindow || mainWindow.isDestroyed()) return
  const look = savedLook()
  const solid = titleBarColors()
  const now = Date.now()
  if (look !== 'sky' || painted?.look !== 'sky' || (change && now >= change.endAt))
    change = undefined
  if (!change) {
    mainWindow.setTitleBarOverlay(solid)
    painted = { look, symbol: solid.symbolColor }
    return
  }
  const flipped = now >= change.flipAt
  if (flipped) painted = { look, symbol: solid.symbolColor }
  const symbolColor = painted?.symbol ?? solid.symbolColor
  mainWindow.setTitleBarOverlay({ ...solid, color: '#00000000', symbolColor })
  captionTimer = setTimeout(paintCaption, (flipped ? change.endAt : change.flipAt) - now)
}

/** Repaint what Windows draws itself after a theme or style change. */
function syncWindowColors(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  mainWindow.setBackgroundColor(currentColors().background)
  paintCaption()
}

/** A light/dark choice made in the app, which the page plays as a slow change. */
function applyTheme(theme: AppSettings['theme']): void {
  const now = Date.now()
  // A second choice this soon is most likely a change turned back, which is saved at its end.
  const back = !!change && now < change.endAt && !change.back
  const still = systemPreferences.getAnimationSettings().prefersReducedMotion
  change = still
    ? undefined
    : { flipAt: now + (back ? 0 : SYMBOLS_FLIP_MS), endAt: now + CHANGE_OVER_MS, back }
  nativeTheme.themeSource = theme
}

function onForeground(): void {
  void (async () => {
    await upgradeWatcher?.check().catch(() => {})
    await host?.onForeground()
  })()
}

function createWindow(): void {
  painted = { look: savedLook(), symbol: currentColors().symbol }
  mainWindow = new BrowserWindow({
    // Custom title bar (rendered by the app); Windows still draws min/max/close on the right.
    titleBarStyle: 'hidden',
    titleBarOverlay: titleBarColors(),
    backgroundColor: currentColors().background,
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 560,
    title: 'Antigravity Desktop',
    show: false,
    autoHideMenuBar: true,
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true, // preload only needs contextBridge + ipcRenderer
      contextIsolation: true,
      nodeIntegration: false,
      // dev screenshot mode: keep rendering when the window is in the background
      backgroundThrottling: !devCapture
    }
  })

  mainWindow.on('ready-to-show', () => mainWindow?.show())
  mainWindow.on('focus', () => {
    pluginHost?.windowFocus(true)
    attention.onFocus()
    onForeground()
  })
  mainWindow.on('blur', () => {
    pluginHost?.windowFocus(false)
    attention.onBlur()
  })
  mainWindow.on('hide', () => host?.onWindowHide())
  // Closing hides the window to the tray (sessions keep running); quitting really closes it.
  mainWindow.on('close', (e) => {
    if (
      !shouldHideOnClose({
        quitting,
        closeToTray: host?.getSettings().closeToTray === true,
        hasTray: tray !== null
      })
    )
      return
    e.preventDefault()
    mainWindow?.hide()
    if (!trayHintShown && process.platform === 'win32') {
      trayHintShown = true
      const labels = trayLabels(uiLang())
      tray?.displayBalloon({ title: labels.hintTitle, content: labels.hintBody, iconType: 'info' })
    }
  })
  // Windows logoff / shutdown: a window that refuses to close would block it.
  mainWindow.on('session-end', () => (quitting = true))
  nativeTheme.on('updated', syncWindowColors)
  mainWindow.on('closed', () => {
    devWorkspace.dispose()
    attention.clearWindowCues()
    nativeTheme.off('updated', syncWindowColors)
  })
  if (is.dev) {
    // Dev diagnostic: confirms the sandboxed preload exposed the API to the page.
    mainWindow.webContents.on('did-finish-load', () => {
      mainWindow?.webContents
        .executeJavaScript('typeof window.agy + ":" + Object.keys(window.agy || {}).length')
        .then((r) => console.log(`[dev] window.agy = ${r}`))
        .catch(() => {})
    })
  }
  mainWindow.on('closed', () => (mainWindow = null))

  // The app window never navigates away (e.g. a link click in agent text).
  mainWindow.webContents.on('will-frame-navigate', (event) => {
    if (event.isMainFrame || widgets.allows(event.url)) return
    // Only a direct child of a sandboxed app can follow its approved frame-src policy.
    // The app frame itself cannot navigate away, nor can a nested frame create a new tree.
    if (
      event.frame?.parent?.url.startsWith('agy-widget://preview/') &&
      /^https?:\/\//i.test(event.url)
    )
      return
    event.preventDefault()
  })
  mainWindow.webContents.on('will-navigate', (e, url) => {
    const devUrl = process.env['ELECTRON_RENDERER_URL']
    if (!(is.dev && devUrl && url.startsWith(devUrl))) e.preventDefault()
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    if (/^https?:/i.test(details.url)) shell.openExternal(details.url)
    return { action: 'deny' }
  })

  const look = savedLook() // for the first paint, before the page has the settings
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    const url = new URL(process.env['ELECTRON_RENDERER_URL'])
    url.searchParams.set('look', look)
    mainWindow.loadURL(url.href)
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'), { query: { look } })
  }
}

// Dev-only, opt-in: AGY_DEV_CDP_PORT=9333 npm run dev opens Chrome DevTools Protocol on
// loopback so a script can screenshot the window even when it is behind other windows.
// Never enabled in a packaged build.
const cdpPort = process.env['AGY_DEV_CDP_PORT']
const devCapture = is.dev && !!cdpPort && /^\d{2,5}$/.test(cdpPort)
if (devCapture) {
  app.commandLine.appendSwitch('remote-debugging-address', '127.0.0.1')
  app.commandLine.appendSwitch('remote-debugging-port', cdpPort!)
  // Keep painting while covered by other windows (Chromium otherwise stops rendering
  // occluded windows, and screenshots then wait forever). Minimised windows still don't paint.
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
  app.commandLine.appendSwitch('disable-renderer-backgrounding')
}

// One window, one agy process: a second launch (a double-click, or the installer's auto-start
// plus the shortcut) hands over to the running instance instead of opening a twin that would
// share its queue and settings files. Not in dev: a dev run shares the installed app's userData
// and would otherwise quit whenever the installed app is open.
const gotInstanceLock = is.dev || app.requestSingleInstanceLock()
if (!gotInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', showMainWindow)
}

app.whenReady().then(async () => {
  if (!gotInstanceLock) return // the quit above is already under way
  electronApp.setAppUserModelId('org.example.antigravity-desktop')
  // No default menu: its accelerators (Ctrl+Shift+I = DevTools, Ctrl+R = reload…) would steal
  // the app's own shortcuts. Editing keys still work in text fields; F12 DevTools stays in dev.
  Menu.setApplicationMenu(null)
  app.on('browser-window-created', (_, window) => optimizer.watchWindowShortcuts(window))

  protocol.handle('agy-widget', (request) => widgets.serve(request.url))
  ipcMain.handle(IPC.invoke, async (event, method: unknown, ...args: unknown[]) => {
    if (
      !mainWindow ||
      event.sender !== mainWindow.webContents ||
      event.senderFrame !== mainWindow.webContents.mainFrame
    )
      throw new Error('unknown sender')
    if (!isAgyMethod(method)) throw new Error('unknown method')
    return dispatch(method, args)
  })

  // Before the window, so that its first frame already has the saved theme.
  const settings = new AppSettingsStore(join(app.getPath('userData'), 'app-settings.json'))
  appSettings = settings
  nativeTheme.themeSource = settings.get().theme
  powerMonitor.on('resume', onForeground)
  createWindow()
  agentReady = boot(settings)
  try {
    await agentReady
    syncTray()
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    mainWindow?.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(errorPage(msg)))
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('before-quit', () => {
  quitting = true
  attention.dispose()
  activityService?.dispose()
  host?.dispose()
  devWorkspace.dispose()
  work?.dispose()
  worktrees?.stop()
  acp?.dispose()
  void bridge?.stop()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
