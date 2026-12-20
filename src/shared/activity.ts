export type ActivityKind = 'task' | 'subagent'
export type ActivitySource = 'acp' | 'brain' | 'desktop' | 'server' | 'swarm'
export type ActivityStatus = 'running' | 'completed' | 'failed' | 'idle'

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
  stepIndex?: number
  hasDetail: boolean
}

export interface ActivityDetail {
  item: ActivityItem
  log?: string
  truncated?: boolean
  emptyReason?: 'missing' | 'empty'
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
