import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import { IPC, type AgyApi, type HostBroadcast } from '../shared/ipc-contract'
import type { ManagerEvent } from '../shared/types'

const call =
  (method: string) =>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- each AgyApi method narrows the result
  (...args: unknown[]): Promise<any> =>
    ipcRenderer.invoke(IPC.invoke, method, ...args)

const api: AgyApi = {
  newSession: call('newSession'),
  forkSession: call('forkSession'),
  loadSession: call('loadSession'),
  resumeSession: call('resumeSession'),
  setAdditionalDirectories: call('setAdditionalDirectories'),
  sessionSnapshot: call('sessionSnapshot'),
  closeSession: call('closeSession'),
  loadedIds: call('loadedIds'),
  changeConversation: call('changeConversation'),
  listSessions: call('listSessions'),
  send: call('send'),
  cancel: call('cancel'),
  sendNow: call('sendNow'),
  resolvePermission: call('resolvePermission'),
  answerAsk: call('answerAsk'),
  setConfig: call('setConfig'),
  queueOp: call('queueOp'),
  queueList: call('queueList'),
  pickFolder: call('pickFolder'),
  restartAgent: call('restartAgent'),
  getSettings: call('getSettings'),
  updateSettings: call('updateSettings'),
  agentInfo: call('agentInfo'),
  agyCli: call('agyCli'),
  agyChangelog: call('agyChangelog'),
  usageLog: call('usageLog'),
  usageSnapshots: call('usageSnapshots'),
  logout: call('logout'),
  authenticate: call('authenticate'),
  openExternal: call('openExternal'),
  authSelected: call('authSelected'),
  appInfo: call('appInfo'),
  runtimeCatalog: call('runtimeCatalog'),
  refreshRuntimeCatalog: call('refreshRuntimeCatalog'),
  refreshAccountQuota: call('refreshAccountQuota'),
  setCatalogSurface: call('setCatalogSurface'),
  agyUpgradeState: call('agyUpgradeState'),
  acknowledgeAgyVersion: call('acknowledgeAgyVersion'),
  saveAttachment: call('saveAttachment'),
  pickFiles: call('pickFiles'),
  searchFiles: call('searchFiles'),
  loginWithGoogle: call('loginWithGoogle'),
  gitChanges: call('gitChanges'),
  gitDiff: call('gitDiff'),
  gitBranches: call('gitBranches'),
  gitSetCompare: call('gitSetCompare'),
  gitPr: call('gitPr'),
  openCompare: call('openCompare'),
  revealPath: call('revealPath'),
  openPath: call('openPath'),
  previewPathInfo: call('previewPathInfo'),
  explorePath: call('explorePath'),
  previewFile: call('previewFile'),
  widgetPreview: call('widgetPreview'),
  mcpApp: call('mcpApp'),
  archiveSession: call('archiveSession'),
  unarchiveSession: call('unarchiveSession'),
  repoInfo: call('repoInfo'),
  createWorktree: call('createWorktree'),
  cancelWorktree: call('cancelWorktree'),
  attachWorktreeSession: call('attachWorktreeSession'),
  pluginList: call('pluginList'),
  setPluginEnabled: call('setPluginEnabled'),
  pluginCall: call('pluginCall'),
  work: call('work'),
  dev: call('dev'),
  extension: call('extension'),
  inspectMcp: call('inspectMcp'),
  managedMcp: call('managedMcp'),
  changeMcp: call('changeMcp'),
  sessionMcp: call('sessionMcp'),
  setSessionMcp: call('setSessionMcp'),
  sessionFeatures: call('sessionFeatures'),
  setSessionFeature: call('setSessionFeature'),
  activityList: call('activityList'),
  activityDetail: call('activityDetail'),
  activityWatch: call('activityWatch'),
  activityClear: call('activityClear'),
  // Sandboxed renderers no longer get File.path; Electron's webUtils gives the real path.
  pathForFile: (file) => webUtils.getPathForFile(file),
  onHost(cb) {
    const listener = (_e: IpcRendererEvent, ev: HostBroadcast): void => cb(ev)
    ipcRenderer.on(IPC.host, listener)
    return () => {
      ipcRenderer.removeListener(IPC.host, listener)
    }
  },
  onEvent(cb) {
    const listener = (_e: IpcRendererEvent, ev: ManagerEvent): void => cb(ev)
    ipcRenderer.on(IPC.event, listener)
    return () => {
      ipcRenderer.removeListener(IPC.event, listener)
    }
  }
}

contextBridge.exposeInMainWorld('agy', api)
