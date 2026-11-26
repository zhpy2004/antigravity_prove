import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { IPC, type AgyApi } from '../shared/ipc-contract'
import type { ManagerEvent } from '../shared/types'

const call =
  (method: string) =>
  (...args: unknown[]): Promise<any> =>
    ipcRenderer.invoke(IPC.invoke, method, ...args)

const api: AgyApi = {
  newSession: call('newSession'),
  loadSession: call('loadSession'),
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
  onEvent(cb) {
    const listener = (_e: IpcRendererEvent, ev: ManagerEvent) => cb(ev)
    ipcRenderer.on(IPC.event, listener)
    return () => {
      ipcRenderer.removeListener(IPC.event, listener)
    }
  }
}

contextBridge.exposeInMainWorld('agy', api)
