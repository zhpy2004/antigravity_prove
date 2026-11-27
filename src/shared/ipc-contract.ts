import type {
  AskAnswers,
  ConfigOption,
  ManagerEvent,
  QueueOp,
  QueuedPrompt,
  SessionInit,
  SessionSummary
} from './types'

export const IPC = { invoke: 'agy:invoke', event: 'agy:event' } as const

export type AgyMethod =
  | 'newSession'
  | 'loadSession'
  | 'listSessions'
  | 'send'
  | 'cancel'
  | 'sendNow'
  | 'resolvePermission'
  | 'answerAsk'
  | 'setConfig'
  | 'queueOp'
  | 'queueList'
  | 'pickFolder'
  | 'restartAgent'

const METHODS: ReadonlySet<string> = new Set<AgyMethod>([
  'newSession',
  'loadSession',
  'listSessions',
  'send',
  'cancel',
  'sendNow',
  'resolvePermission',
  'answerAsk',
  'setConfig',
  'queueOp',
  'queueList',
  'pickFolder',
  'restartAgent'
])

/** The main process dispatches only these names, so the renderer can't reach arbitrary properties. */
export function isAgyMethod(x: unknown): x is AgyMethod {
  return typeof x === 'string' && METHODS.has(x)
}

export interface AgyApi {
  newSession(cwd: string): Promise<SessionInit>
  loadSession(id: string, cwd: string): Promise<SessionInit>
  listSessions(): Promise<SessionSummary[]>
  send(id: string, text: string): Promise<'sent' | 'queued'>
  cancel(id: string): Promise<void>
  sendNow(id: string, queueId: string): Promise<void>
  resolvePermission(
    id: string,
    requestKey: string,
    choice: 'allow' | 'deny',
    remember: boolean
  ): Promise<void>
  answerAsk(id: string, askId: string, answers: AskAnswers): Promise<void>
  /** agy's updated option list, when it sends one. */
  setConfig(id: string, configId: string, value: string): Promise<ConfigOption[] | undefined>
  queueOp(op: QueueOp): Promise<void>
  queueList(id: string): Promise<QueuedPrompt[]>
  pickFolder(): Promise<string | null>
  restartAgent(): Promise<void>
  onEvent(cb: (e: ManagerEvent) => void): () => void
}
