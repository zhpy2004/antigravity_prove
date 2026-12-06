import {
  app,
  shell,
  BrowserWindow,
  ipcMain,
  dialog,
  Menu,
  nativeImage,
  nativeTheme,
  Notification,
  Tray
} from 'electron'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { locateAgy, MIN_AGY_VERSION, defaultAgyPath } from './agy/locate'
import { AcpClient } from './agy/acp-client'
import { HostBridgeServer } from './bridge/bridge-server'
import { PromptQueue } from './queue'
import { SessionManager } from './session-manager'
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
import { AgyCli } from './agy/agy-cli'
import { AppSettingsStore } from './app-settings'
import { HostServices, isHostMethod } from './host-services'
import { GitService, isGitMethod } from './git/git-service'
import { WorktreeStore } from './git/worktree'
import { WorktreeService, isWorktreeMethod } from './git/worktree-service'
import { UsageLog } from './usage-log'
import { UsageSnapshots } from './usage-snapshots'
import { holdUntilDone, shouldNotify } from './notify'
import { openLoginWindow } from './login-window'
import { shouldHideOnClose, trayLabels } from './tray'
import { mainPlugins } from '@plugins/main'
import { PluginHost } from './plugins/plugin-host'
import { SessionFeatureStore } from './plugins/session-features'
import { FeatureService, sanitizeFeatures } from './plugins/feature-service'

const heldNotifications = new Set<object>()
import { mkdirSync } from 'fs'
import { IPC, isAgyMethod } from '../shared/ipc-contract'
import type { ManagerEvent, SessionInit } from '../shared/types'
import type { PluginInfo, SessionFeatureInfo } from '../shared/plugin-api'

let mainWindow: BrowserWindow | null = null
/** System tray icon: exists while "keep running in the tray" is on. */
let tray: Tray | null = null
/** The app is really quitting (tray menu, installer, logoff): closing the window must not hide it. */
let quitting = false
let trayHintShown = false
let agyPath: string | null = null
let acp: AcpClient | null = null
let manager: SessionManager | null = null
let bridge: HostBridgeServer | null = null
let queue: PromptQueue | null = null
let ownSessions: OwnSessions | null = null
let sessionConfig: SessionConfigStore | null = null
/** Preferences, agy's read-only commands, agent info (see host-services.ts). */
let host: HostServices | null = null
let usageLog: UsageLog | null = null
let git: GitService | null = null
let worktrees: WorktreeService | null = null
let worktreeStore: WorktreeStore | null = null
let archive: SessionArchive | null = null
let archived: ArchivedSessions | null = null
/** Plugins and the per-session feature switches; created once in boot(), reused by every agent (re)start. */
let pluginHost: PluginHost | null = null
let featureService: FeatureService | null = null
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

function forward(e: ManagerEvent): void {
  host?.onManagerEvent(e)
  if (e.type === 'update' && e.update.sessionUpdate === 'session_info_update') {
    const title = (e.update as { title?: unknown }).title
    if (typeof title === 'string') titles.set(e.sessionId, title)
  }
  notify(e)
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.event, e)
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
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: labels.show, click: showMainWindow },
        { type: 'separator' },
        { label: labels.quit, click: () => app.quit() }
      ])
    )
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
    acp: client,
    bridge,
    queue,
    nodeExecPath: process.execPath,
    mcpScriptPath: mcpScriptPath(),
    configStore: sessionConfig ?? undefined,
    plugins: featureService ?? undefined,
    usageLog: usageLog ?? undefined,
    onTier: (tier) => host?.recordTier(tier),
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
  m.on('event', (e) => git?.onManagerEvent(e))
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
  const old = acp
  const oldManager = manager
  acp = null
  manager = null
  oldManager?.removeAllListeners('event')
  oldManager?.dispose() // unregisters its agyhost sessions from the bridge
  old?.dispose()
  await startAgent()
}

async function boot(): Promise<void> {
  const found = await locateAgy() // never PATH; throws with path + versions
  agyPath = found.path
  agyHome = join(app.getPath('userData'), 'agy-home')
  mkdirSync(agyHome, { recursive: true })
  ownSessions = new OwnSessions(join(app.getPath('userData'), 'own-sessions.json'))
  sessionConfig = new SessionConfigStore(join(app.getPath('userData'), 'session-config.json'))
  const settings = new AppSettingsStore(join(app.getPath('userData'), 'app-settings.json'))
  usageLog = new UsageLog(join(app.getPath('userData'), 'usage-log.jsonl'))
  try {
    ownSessions.adopt([...usageLog.sessionIds(), ...sessionConfig.ids()])
  } catch {
    /* only affects which older sessions the sidebar lists */
  }
  const usageSnapshots = new UsageSnapshots(join(app.getPath('userData'), 'usage-snapshots.jsonl'))
  nativeTheme.themeSource = settings.get().theme
  host = new HostServices({
    settings,
    cli: new AgyCli({ agyPath: found.path, cwd: agyHome }),
    broadcast: (e) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.host, e)
      if (e.type === 'settings') syncTray()
    },
    applyTheme: (theme) => (nativeTheme.themeSource = theme),
    usageLog,
    usageSnapshots,
    acp: () => acp,
    openExternal: (url) => shell.openExternal(url),
    authSettingsFile: join(app.getPath('home'), '.gemini', 'settings.json'),
    appInfo: { appVersion: app.getVersion(), agyPath: found.path },
    attachmentsDir: join(app.getPath('userData'), 'attachments'),
    openLoginWindow: () => openLoginWindow({ agyPath: found.path, cwd: agyHome }),
    restartAgent: () => restartAgent(),
    focusApp: () => {
      if (!mainWindow || mainWindow.isDestroyed()) return
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.show()
      mainWindow.focus()
    }
  })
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
  bridge = new HostBridgeServer((hostKey, tool, args) => {
    if (!manager) return Promise.reject(new Error('agent not running'))
    return manager.handleBridgeCall(hostKey, tool, args)
  })
  await bridge.start()
  await pluginsReady // before the first session: its features are injected at session start
  await startAgent()
  worktrees.start()
  // Quota and credits for the composer and the usage page; ~8 s each, never blocks startup.
  void host.agyCli('usage')
  void host.agyCli('credits')
}

function errorPage(message: string): string {
  const esc = (s: string): string =>
    s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
  // Shown before the renderer (and its language switch) exists: follow the system language.
  const zh = app.getLocale().toLowerCase().startsWith('zh')
  const path = `<code>${esc(defaultAgyPath())}</code>`
  const heading = zh ? '无法启动 agy' : 'Cannot start agy'
  const expected = zh
    ? `需要：${path}，版本 &ge; ${MIN_AGY_VERSION}。不会在 PATH 里查找。`
    : `Expected: ${path}, version &ge; ${MIN_AGY_VERSION}. PATH is not searched.`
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

async function dispatch(method: string, args: unknown[]): Promise<unknown> {
  if (method === 'previewFile' || method === 'previewPathInfo' || method === 'explorePath') {
    const [id, path] = args
    if (typeof id !== 'string' || !id) {
      if (method === 'explorePath') throw new Error('denied')
      return { kind: 'error', reason: 'denied' }
    }
    const cwd = manager?.cwdOf(id)
    const session = { id, home: app.getPath('home') }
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
    const patch = { ...(args[0] as Record<string, unknown>) }
    delete patch.plugins
    args = [patch]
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
    return a[method](...args)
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
  if (method === 'setSessionFeature') {
    if (!featureService) throw new Error('Not ready')
    const [sessionId, key, on] = args
    if (typeof sessionId !== 'string' || typeof key !== 'string' || typeof on !== 'boolean')
      throw new Error('Invalid arguments')
    return featureService.setSessionFeature(sessionId, key, on, manager)
  }
  if (method === 'newSession') args = [args[0], sanitizeFeatures(args[1])]
  const m = manager as unknown as Record<string, (...a: unknown[]) => unknown>
  if (method === 'loadSession' && typeof args[0] === 'string')
    worktrees?.assertNotRemoving(args[0], typeof args[1] === 'string' ? args[1] : undefined)
  const loadingId = method === 'loadSession' && typeof args[0] === 'string' ? args[0] : null
  if (loadingId) git?.beginLoad(loadingId) // replayed history must not bind PRs to today's branch
  let result: unknown
  try {
    result = await m[method](...args)
  } finally {
    if (loadingId) git?.endLoad(loadingId)
  }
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
  }
  return result
}

/** Caption-button colours that match the renderer's title bar (see styles.css --sidebar). */
function titleBarColors(): { color: string; symbolColor: string; height: number } {
  const dark = nativeTheme.shouldUseDarkColors
  return {
    color: dark ? '#1f1e1d' : '#f0eee6',
    symbolColor: dark ? '#a3a19a' : '#6b6a65',
    height: 40
  }
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    // Custom title bar (rendered by the app); Windows still draws min/max/close on the right.
    titleBarStyle: 'hidden',
    titleBarOverlay: titleBarColors(),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#262624' : '#faf9f5',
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
  mainWindow.on('focus', () => pluginHost?.windowFocus(true))
  mainWindow.on('blur', () => pluginHost?.windowFocus(false))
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
  const onTheme = (): void => mainWindow?.setTitleBarOverlay(titleBarColors())
  nativeTheme.on('updated', onTheme)
  mainWindow.on('closed', () => nativeTheme.off('updated', onTheme))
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
  mainWindow.webContents.on('will-navigate', (e, url) => {
    const devUrl = process.env['ELECTRON_RENDERER_URL']
    if (!(is.dev && devUrl && url.startsWith(devUrl))) e.preventDefault()
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    if (/^https?:/i.test(details.url)) shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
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

  ipcMain.handle(IPC.invoke, async (event, method: unknown, ...args: unknown[]) => {
    if (!mainWindow || event.sender !== mainWindow.webContents) throw new Error('unknown sender')
    if (!isAgyMethod(method)) throw new Error('unknown method')
    return dispatch(method, args)
  })

  createWindow()
  agentReady = boot()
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
  worktrees?.stop()
  acp?.dispose()
  void bridge?.stop()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
