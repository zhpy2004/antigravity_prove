export type ShellName = 'PowerShell' | 'CMD' | 'Git Bash'
export interface DevProfile {
  name: string
  executable: string
  args: string[]
  cwd: string
  port?: number
  env?: Record<string, string>
  url?: string
  autoPort?: boolean
  autoVerify?: boolean
}
export interface TerminalInfo {
  id: string
  title: string
  shell?: ShellName
  profile?: DevProfile
  url?: string
  code?: number
  started?: number
  ended?: number
  seq: number
  output: string
}
export interface PageInfo {
  url: string
  title: string
  loading: boolean
  back: boolean
  forward: boolean
  logs: string[]
  report?: string
  picking?: boolean
  autoVerify: boolean
}
export type EditorFile = { path: string; text: string; revision: string }
export interface DevSnapshot {
  file?: EditorFile
  pages?: { id: string; title: string; url: string }[]
  selectedPage?: string
  terminals: TerminalInfo[]
  page?: PageInfo
  profiles?: DevProfile[]
  configError?: boolean
  shells?: ShellName[]
  selected?: string
  screenshot?: string
  cancelled?: boolean
}
export type DevRect = { x: number; y: number; width: number; height: number }
export type DevAction =
  | {
      kind:
        | 'list'
        | 'profiles'
        | 'hide'
        | 'back'
        | 'forward'
        | 'refresh'
        | 'capture'
        | 'verify'
        | 'pick'
        | 'closePage'
    }
  | { kind: 'readFile'; path: string }
  | { kind: 'saveFile'; path: string; text: string; revision: string }
  | { kind: 'newPage' }
  | { kind: 'selectPage' | 'removePage'; id: string }
  | { kind: 'open'; shell: ShellName }
  | { kind: 'input'; id: string; data: string }
  | { kind: 'resize'; id: string; cols: number; rows: number }
  | { kind: 'close' | 'restart' | 'stop' | 'clear'; id: string }
  | { kind: 'start'; name: string }
  | { kind: 'custom'; command: string; port?: number }
  | { kind: 'navigate'; url: string }
  | { kind: 'bounds'; rect: DevRect }
  | { kind: 'autoVerify'; enabled: boolean }
export type DevEvent = { type: 'dev'; sessionId: string } & (
  | { event: 'changed' }
  | { event: 'data'; id: string; seq: number; data: string }
  | { event: 'show'; pane: 'terminal' | 'browser'; id?: string }
  | { event: 'shortcut'; key: 'terminal' | 'browser' | 'capture' }
  | { event: 'element'; text: string }
)
