export const WORK_MODEL_UNAVAILABLE = 'WORK_MODEL_UNAVAILABLE'
export function formatUnavailableModelError(model: string): string {
  return `${WORK_MODEL_UNAVAILABLE}:${model}`
}
export function parseUnavailableModelError(error: unknown): string | null {
  if (
    error &&
    typeof error === 'object' &&
    'code' in error &&
    error.code === WORK_MODEL_UNAVAILABLE &&
    'model' in error &&
    typeof error.model === 'string' &&
    error.model.trim()
  )
    return error.model.trim()
  const message = error instanceof Error ? error.message : String(error)
  const match = message.match(/WORK_MODEL_UNAVAILABLE:\s*([^\r\n]+)/)
  return match?.[1].trim() || null
}
export interface ScheduleHistoryEntry {
  time: number
  session?: string
  status: string
  error?: string
  model?: string
}
export interface ScheduleInput {
  name: string
  prompt: string
  cron?: string
  once?: number
  catchUp: boolean
  enabled: boolean
  model?: string
  mode: 'default' | 'plan' | 'accept-edits'
  mcp?: string[]
  skills?: string[]
}
export interface Schedule extends ScheduleInput {
  id: string
  /** Set by the host after approval, invalidated on changes to the execution rule. */
  approved?: boolean
  cwd: string
  parent: string
  next?: number
  history: ScheduleHistoryEntry[]
}
export interface Finding {
  file: string
  line: number
  title: string
  detail: string
  severity: 'high' | 'medium' | 'low'
  dismissed?: boolean
}
export interface WorkRun {
  id: string
  parent?: string
  title: string
  prompt: string
  output: string
  end?: number
  status: 'running' | 'stopped' | 'failed' | 'done' | 'starting'
  time: number
  schedule?: string
  review?: boolean
}
export interface PullStatus {
  repo: string
  number: number
  title: string
  head: string
  state: string
  url: string
  checks: { name: string; state: string; url?: string }[]
  comments: { id: number; author: string; body: string }[]
  merge: boolean
  fix: boolean
  archive: boolean
  error?: string
}
export interface SwarmOverview {
  screenshots?: { key: string; agent: string; caption: string }[]
  image?: string
  title: string
  headline: string
  phase: string
  members: { name: string; role: string; status: string; task: string }[]
  threads: { title: string; goal: string; tasks?: string[] }[]
  attention: { title: string; why: string }[]
  posts: { agent: string; text: string }[]
}
export interface WorkState {
  cancelled?: boolean
  swarm?: SwarmOverview
  runs: WorkRun[]
  schedules: Schedule[]
  sessions: { id: string; title: string; running: boolean }[]
  findings: Finding[]
  reported?: boolean
  reviewId?: string
  pr?: PullStatus
}
export type WorkAction =
  | { kind: 'list'; swarm?: boolean; screenshot?: string }
  | { kind: 'review' | 'pr' }
  | { kind: 'spawn'; prompts: string[] }
  | { kind: 'message'; id: string; text: string }
  | { kind: 'stop' | 'retry' | 'run' | 'delete'; id: string }
  | { kind: 'save'; id?: string; value: ScheduleInput }
  | { kind: 'dismiss' | 'fix'; index?: number }
  | { kind: 'enable'; id: string; enabled: boolean }
  | {
      kind: 'prFix' | 'prAuto' | 'prMerge' | 'prArchive'
      repo: string
      number: number
      enabled: boolean
    }
