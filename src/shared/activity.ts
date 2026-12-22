export type ActivityKind = 'task' | 'subagent'
export type ActivitySource = 'acp' | 'brain' | 'desktop' | 'server' | 'swarm'
export type ActivityStatus = 'running' | 'completed' | 'failed' | 'idle'

export interface ActivitySubagentCounts {
  read?: number
  search?: number
  edit?: number
  execute?: number
  other?: number
}

export type ActivitySubagentStep =
  | {
      kind: 'group'
      label: string
      counts?: ActivitySubagentCounts
      delta?: string
      details: string[]
    }
  | {
      kind: 'text'
      text: string
    }

export interface ActivityItem {
  kind: ActivityKind
  source: ActivitySource
  id: string
  title: string
  subtitle?: string
  status: ActivityStatus
  startedAt?: number
  finishedAt?: number
  durationMs?: number
  command?: string
  exitCode?: number
  taskId?: string
  toolCallId?: string
  stepIndex?: number
  role?: string
  subagentType?: string
  model?: string
  stepCount?: number
  prompt?: string
  swarmMember?: string
  hasDetail: boolean
}

export interface ActivityDetail {
  item: ActivityItem
  log?: string
  truncated?: boolean
  emptyReason?: 'missing' | 'empty'
  prompt?: string
  model?: string
  steps?: ActivitySubagentStep[]
  reply?: string
}

export interface ActivitySnapshot {
  sessionId: string
  running: ActivityItem[]
  completed: ActivityItem[]
  updatedAt: number
}

export function emptyActivitySnapshot(sessionId: string, updatedAt = 0): ActivitySnapshot {
  return { sessionId, running: [], completed: [], updatedAt }
}
