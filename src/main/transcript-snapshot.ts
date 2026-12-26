import { join } from 'node:path'
import type { ToolKind, ToolStatus, TranscriptItem, TranscriptSnapshot } from '../shared/types'
import {
  classifyTool,
  cleanText,
  describeToolCall,
  extractCommandArgs,
  findBrainSystemDir,
  isSafeDir,
  parseJson,
  parseTimestamp,
  readSafeFile,
  record,
  stripPromptWrapper,
  UUID_RE
} from './brain-activity'

const TRANSCRIPT_SNAPSHOT_LIMIT = 2 * 1024 * 1024
const MAX_SNAPSHOT_ITEMS = 400
const SNAPSHOT_TEXT_LIMIT = 32_768

function mapToolKind(kind: ReturnType<typeof classifyTool>): ToolKind {
  if (kind === 'read' || kind === 'edit' || kind === 'search' || kind === 'execute') return kind
  return 'other'
}

function mapToolStatus(raw: unknown): ToolStatus {
  const status = typeof raw === 'string' ? raw.toUpperCase() : ''
  if (status === 'RUNNING' || status === 'IN_PROGRESS') return 'in_progress'
  if (status === 'FAILED' || status === 'ERROR') return 'failed'
  if (status === 'PENDING') return 'pending'
  return 'completed'
}

/**
 * Read a bounded, strictly read-only snapshot of agy Core's local `transcript.jsonl`
 * for instant cold-open display before `session/resume` attaches. Degrades silently
 * to `null` whenever files are missing, unsafe, malformed, or use an unknown layout.
 */
export async function readTranscriptSnapshot(
  home: string,
  sessionId: string
): Promise<TranscriptSnapshot | null> {
  if (!home || !UUID_RE.test(sessionId)) return null
  const sysDir = await findBrainSystemDir(home, sessionId)
  if (!sysDir) return null
  const logsDir = join(sysDir, 'logs')
  if (!(await isSafeDir(logsDir))) return null
  const file = await readSafeFile(
    join(logsDir, 'transcript.jsonl'),
    TRANSCRIPT_SNAPSHOT_LIMIT,
    'tail'
  )
  if (!file || !file.text.trim()) return null

  const items: TranscriptItem[] = []
  let activeUserIndex: number | null = null
  let turnStart: number | undefined
  let turnLast: number | undefined

  const flushDuration = (): void => {
    if (activeUserIndex === null || turnStart === undefined) return
    if (turnLast !== undefined && turnLast >= turnStart) {
      const current = items[activeUserIndex]
      if (current?.type === 'user') {
        items[activeUserIndex] = { ...current, durationMs: turnLast - turnStart }
      }
    }
    activeUserIndex = null
    turnStart = undefined
    turnLast = undefined
  }

  for (const line of file.text.split(/\r?\n/)) {
    if (!line.trim()) continue
    const row = parseJson(line)
    if (!row) continue
    const ts = parseTimestamp(row.created_at)
    const type = typeof row.type === 'string' ? row.type.toUpperCase() : ''
    const source = typeof row.source === 'string' ? row.source.toUpperCase() : ''

    if (type === 'USER_INPUT' || source === 'USER_EXPLICIT') {
      flushDuration()
      const raw = typeof row.content === 'string' ? stripPromptWrapper(row.content) : ''
      const text = cleanText(raw, SNAPSHOT_TEXT_LIMIT)
      if (!text) continue
      activeUserIndex = items.length
      turnStart = ts
      turnLast = undefined
      items.push({ type: 'user', id: `snap-user-${items.length}`, text })
      continue
    }

    if (
      activeUserIndex !== null &&
      turnStart !== undefined &&
      ts !== undefined &&
      ts >= turnStart
    ) {
      turnLast = ts
    }

    if (type === 'PLANNER_RESPONSE') {
      const thinking =
        typeof row.thinking === 'string' ? cleanText(row.thinking, SNAPSHOT_TEXT_LIMIT) : ''
      if (thinking) {
        items.push({ type: 'thought', id: `snap-thought-${items.length}`, text: thinking })
      }
      const content =
        typeof row.content === 'string' ? cleanText(row.content, SNAPSHOT_TEXT_LIMIT) : ''
      if (content) {
        items.push({ type: 'agent', id: `snap-agent-${items.length}`, text: content })
      }
      const toolCalls = Array.isArray(row.tool_calls) ? row.tool_calls : []
      const status = mapToolStatus(row.status)
      for (const rawTc of toolCalls) {
        const tc = record(rawTc)
        const name = typeof tc.name === 'string' ? cleanText(tc.name, 120) : ''
        if (!name) continue
        let args = record(tc.args)
        if (typeof tc.argumentsJson === 'string') {
          const parsed = parseJson(tc.argumentsJson)
          if (parsed) args = { ...parsed, ...args }
        }
        const kind = classifyTool(name)
        const title = describeToolCall(kind, args) ?? name
        items.push({
          type: 'tool',
          id: `snap-tool-${items.length}`,
          name,
          kind: mapToolKind(kind),
          status,
          title,
          paths: [],
          diffs: []
        })
      }
    } else if (type === 'RUN_COMMAND') {
      const args = extractCommandArgs(row)
      const title = args.toolSummary ?? args.command ?? 'run_command'
      items.push({
        type: 'tool',
        id: `snap-tool-${items.length}`,
        name: 'run_command',
        kind: 'execute',
        status: mapToolStatus(row.status),
        title,
        paths: [],
        diffs: []
      })
    }
  }
  flushDuration()

  if (items.length === 0) return null
  const itemTruncated = items.length > MAX_SNAPSHOT_ITEMS
  return {
    sessionId,
    items: itemTruncated ? items.slice(-MAX_SNAPSHOT_ITEMS) : items,
    truncated: file.truncated || itemTruncated
  }
}
