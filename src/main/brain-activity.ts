import { lstat, open, readdir, realpath } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { maskText } from './mcp-mask'

const UUID_RE = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i
const PRODUCTS = ['antigravity-cli', 'antigravity'] as const
const TASK_FILE_RE = /^task-(\d{1,7})\.log$/i
const JSON_FILE_RE = /^[\w.-]+\.json$/i
const TASK_LOG_LIMIT = 256 * 1024
const TRANSCRIPT_LIMIT = 2 * 1024 * 1024
const MESSAGE_LIMIT = 128 * 1024
const MAX_MESSAGES = 200
const MAX_TASKS = 64

export interface BrainTaskEntry {
  stepIndex: number
  taskId: string
  toolCallId?: string
  title: string
  command?: string
  status: 'running' | 'completed' | 'failed'
  startedAt?: number
  finishedAt?: number
  durationMs?: number
  exitCode?: number
  hasLog: boolean
  hasStepOutput: boolean
}

export interface BrainTaskLogResult {
  log: string
  truncated: boolean
  emptyReason?: 'missing' | 'empty'
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

const str = (value: unknown, limit = 500): string | undefined =>
  typeof value === 'string' && value.trim() ? maskText(value.trim().slice(0, limit)) : undefined

function parseJson(raw: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

function parseTimestamp(value: unknown): number | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined
  const ms = Date.parse(value)
  return Number.isFinite(ms) && ms >= 0 ? ms : undefined
}

function parseDurationMs(content: string): number | undefined {
  const m = /\bDuration:\s*(\d+(?:\.\d+)?)\s*(ms|s|m)\b/i.exec(content)
  if (!m) return undefined
  const value = Number(m[1])
  if (!Number.isFinite(value) || value < 0) return undefined
  const unit = m[2].toLowerCase()
  if (unit === 'ms') return Math.round(value)
  if (unit === 's') return Math.round(value * 1000)
  return Math.round(value * 60_000)
}

function parseExitCode(content: string): number | undefined {
  const m = /\bCommand exited with code\s+(-?\d+)\b/i.exec(content)
  if (!m) return undefined
  const code = Number(m[1])
  return Number.isSafeInteger(code) ? code : undefined
}

async function isSafeDir(dirPath: string): Promise<boolean> {
  try {
    const meta = await lstat(dirPath)
    if (!meta.isDirectory() || meta.isSymbolicLink()) return false
    return relative(dirPath, await realpath(dirPath)) === ''
  } catch {
    return false
  }
}

async function readSafeFile(
  filePath: string,
  limit: number,
  mode: 'full' | 'tail'
): Promise<{
  text: string
  truncated: boolean
  meta: { birthtimeMs: number; mtimeMs: number }
} | null> {
  try {
    const meta = await lstat(filePath)
    if (!meta.isFile() || meta.nlink !== 1 || relative(filePath, await realpath(filePath)) !== '')
      return null
    if (mode === 'full' && meta.size > limit) return null
    const fh = await open(filePath, 'r')
    try {
      const opened = await fh.stat()
      if (
        !opened.isFile() ||
        opened.nlink !== 1 ||
        opened.ino !== meta.ino ||
        opened.dev !== meta.dev ||
        relative(filePath, await realpath(filePath)) !== ''
      )
        return null
      const truncated = mode === 'tail' && meta.size > limit
      const offset = truncated ? Math.max(0, meta.size - limit) : 0
      const length = Math.max(0, meta.size - offset)
      if (length === 0)
        return {
          text: '',
          truncated: false,
          meta: { birthtimeMs: meta.birthtimeMs, mtimeMs: meta.mtimeMs }
        }
      const bytes = Buffer.alloc(length)
      const { bytesRead } = await fh.read(bytes, 0, length, offset)
      let body = bytes.toString('utf8', 0, bytesRead)
      if (truncated) {
        const nl = body.indexOf('\n')
        if (nl >= 0) body = body.slice(nl + 1)
      }
      return {
        text: body,
        truncated,
        meta: { birthtimeMs: meta.birthtimeMs, mtimeMs: meta.mtimeMs }
      }
    } finally {
      await fh.close()
    }
  } catch {
    return null
  }
}

async function safeFileExists(filePath: string): Promise<boolean> {
  try {
    const meta = await lstat(filePath)
    if (!meta.isFile() || meta.nlink !== 1) return false
    return relative(filePath, await realpath(filePath)) === ''
  } catch {
    return false
  }
}

async function safeFileTimes(
  filePath: string
): Promise<{ birthtimeMs: number; mtimeMs: number } | null> {
  try {
    const meta = await lstat(filePath)
    if (!meta.isFile() || meta.nlink !== 1 || relative(filePath, await realpath(filePath)) !== '')
      return null
    return { birthtimeMs: meta.birthtimeMs, mtimeMs: meta.mtimeMs }
  } catch {
    return null
  }
}

/** Resolve and validate `~/.gemini/{antigravity-cli,antigravity}/brain/<sessionId>/.system_generated`. */
export async function findBrainSystemDir(home: string, sessionId: string): Promise<string | null> {
  if (!home || !UUID_RE.test(sessionId)) return null
  for (const product of PRODUCTS) {
    const dir = join(home, '.gemini', product, 'brain', sessionId, '.system_generated')
    if (await isSafeDir(dir)) return dir
  }
  return null
}

function validStepIndex(stepIndex: number): boolean {
  return Number.isSafeInteger(stepIndex) && stepIndex >= 0 && stepIndex <= 9_999_999
}

function extractCommandArgs(obj: Record<string, unknown>): {
  command?: string
  toolSummary?: string
  toolCallId?: string
} {
  let command = str(obj.command, 400) ?? str(obj.CommandLine, 400)
  let toolSummary = str(obj.tool_summary, 200) ?? str(obj.toolSummary, 200)
  let toolCallId = typeof obj.toolCallId === 'string' ? obj.toolCallId : undefined

  const toolCalls = Array.isArray(obj.tool_calls) ? obj.tool_calls : []
  if (toolCalls.length > 0) {
    const first = record(toolCalls[0])
    if (typeof first.id === 'string' && !toolCallId) toolCallId = first.id
    const args = record(first.args)
    command ??= str(args.CommandLine, 400) ?? str(args.command, 400)
    toolSummary ??= str(args.toolSummary, 200) ?? str(args.tool_summary, 200)
    if (typeof first.argumentsJson === 'string') {
      const parsed = parseJson(first.argumentsJson)
      if (parsed) {
        command ??= str(parsed.CommandLine, 400) ?? str(parsed.command, 400)
        toolSummary ??= str(parsed.toolSummary, 200) ?? str(parsed.tool_summary, 200)
      }
    }
  }
  return { command, toolSummary, toolCallId }
}

interface TranscriptStepInfo {
  stepIndex: number
  createdAt?: number
  status?: string
  command?: string
  toolSummary?: string
  toolCallId?: string
}

interface CompletionInfo {
  stepIndex: number
  taskId: string
  toolCallId?: string
  title?: string
  command?: string
  finishedAt?: number
  durationMs?: number
  exitCode?: number
}

function cleanMessageTitle(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  const stripped = raw.replace(/\s+finished$/i, '').trim()
  return stripped || raw
}

export async function readBrainTasks(home: string, sessionId: string): Promise<BrainTaskEntry[]> {
  const sysDir = await findBrainSystemDir(home, sessionId)
  if (!sysDir) return []

  const stepsByIndex = new Map<number, TranscriptStepInfo>()
  const transcript = await readSafeFile(
    join(sysDir, 'logs', 'transcript.jsonl'),
    TRANSCRIPT_LIMIT,
    'tail'
  )
  if (transcript) {
    for (const line of transcript.text.split(/\r?\n/)) {
      if (!line.trim()) continue
      const row = parseJson(line)
      if (!row) continue
      const stepIndex = typeof row.step_index === 'number' ? row.step_index : undefined
      if (stepIndex === undefined || !validStepIndex(stepIndex)) continue
      const status = typeof row.status === 'string' ? row.status.toUpperCase() : undefined
      const args = extractCommandArgs(row)
      const isRunStep =
        row.type === 'RUN_COMMAND' ||
        (Array.isArray(row.tool_calls) &&
          row.tool_calls.some((tc) => record(tc).name === 'run_command')) ||
        (status === 'RUNNING' && Boolean(args.command || args.toolSummary))
      if (!isRunStep && status !== 'RUNNING') continue
      stepsByIndex.set(stepIndex, {
        stepIndex,
        createdAt: parseTimestamp(row.created_at),
        status,
        command: args.command,
        toolSummary: args.toolSummary,
        toolCallId: args.toolCallId
      })
    }
  }

  const completions = new Map<number, CompletionInfo>()
  const messagesDir = join(sysDir, 'messages')
  if (await isSafeDir(messagesDir)) {
    let entries: string[]
    try {
      entries = (await readdir(messagesDir))
        .filter((name) => name.toLowerCase() !== 'read.json' && JSON_FILE_RE.test(name))
        .slice(0, MAX_MESSAGES)
    } catch {
      entries = []
    }
    const senderPrefix = `${sessionId.toLowerCase()}/task-`
    for (const file of entries) {
      const data = await readSafeFile(join(messagesDir, file), MESSAGE_LIMIT, 'full')
      if (!data) continue
      const msg = parseJson(data.text)
      if (!msg) continue
      const sender = typeof msg.sender === 'string' ? msg.sender : ''
      const content = typeof msg.content === 'string' ? msg.content : ''
      const meta = record(msg.sourceMetadata)
      const toolMeta = record(meta.tool)
      const toolCall = record(toolMeta.toolCall)

      let stepIndex: number | undefined
      if (sender.toLowerCase().startsWith(senderPrefix)) {
        const suffix = sender.slice(senderPrefix.length)
        if (/^\d{1,7}$/.test(suffix)) stepIndex = Number(suffix)
      } else if (
        toolCall.name === 'run_command' &&
        typeof toolMeta.stepIndex === 'number' &&
        validStepIndex(toolMeta.stepIndex) &&
        /finished with result:/i.test(content)
      ) {
        stepIndex = toolMeta.stepIndex
      }
      if (stepIndex === undefined || !validStepIndex(stepIndex)) continue

      let command: string | undefined
      let toolSummary: string | undefined
      if (typeof toolCall.argumentsJson === 'string') {
        const parsedArgs = parseJson(toolCall.argumentsJson)
        if (parsedArgs) {
          command = str(parsedArgs.CommandLine, 400) ?? str(parsedArgs.command, 400)
          toolSummary = str(parsedArgs.toolSummary, 200) ?? str(parsedArgs.tool_summary, 200)
        }
      }
      const renderDetails = record(msg.renderDetails)
      const title =
        cleanMessageTitle(str(renderDetails.messageTitle, 200)) ?? toolSummary ?? command
      const exitCode = parseExitCode(content)
      const durationMs = parseDurationMs(content)
      const finishedAt = parseTimestamp(msg.timestamp)
      completions.set(stepIndex, {
        stepIndex,
        taskId: sender || `${sessionId}/task-${stepIndex}`,
        toolCallId: typeof toolCall.id === 'string' ? toolCall.id : undefined,
        title,
        command,
        finishedAt,
        durationMs,
        exitCode
      })
    }
  }

  const taskLogTimes = new Map<number, { birthtimeMs: number; mtimeMs: number }>()
  const tasksDir = join(sysDir, 'tasks')
  if (await isSafeDir(tasksDir)) {
    let entries: string[]
    try {
      entries = (await readdir(tasksDir))
        .filter((name) => TASK_FILE_RE.test(name))
        .slice(0, MAX_TASKS)
    } catch {
      entries = []
    }
    for (const file of entries) {
      const m = TASK_FILE_RE.exec(file)
      if (!m) continue
      const stepIndex = Number(m[1])
      if (!validStepIndex(stepIndex)) continue
      const times = await safeFileTimes(join(tasksDir, file))
      if (times) taskLogTimes.set(stepIndex, times)
    }
  }

  const indices = new Set<number>()
  for (const idx of taskLogTimes.keys()) indices.add(idx)
  for (const idx of completions.keys()) indices.add(idx)
  for (const [idx, info] of stepsByIndex) {
    if (info.status === 'RUNNING') indices.add(idx)
  }

  const results: BrainTaskEntry[] = []
  for (const stepIndex of [...indices].slice(0, MAX_TASKS)) {
    const step = stepsByIndex.get(stepIndex)
    const done = completions.get(stepIndex)
    const logTime = taskLogTimes.get(stepIndex)
    const hasLog = logTime !== undefined
    const hasStepOutput = await safeFileExists(
      join(sysDir, 'steps', String(stepIndex), 'output.txt')
    )
    const fallbackStart = logTime
      ? Math.round(logTime.birthtimeMs > 0 ? logTime.birthtimeMs : logTime.mtimeMs)
      : undefined
    const startedAt = step?.createdAt ?? fallbackStart
    const durationMs =
      done?.durationMs ??
      (done?.finishedAt !== undefined && startedAt !== undefined && done.finishedAt >= startedAt
        ? done.finishedAt - startedAt
        : undefined)
    const command = done?.command ?? step?.command
    const title = done?.title ?? step?.toolSummary ?? command ?? `Task ${stepIndex}`
    const status: BrainTaskEntry['status'] = done
      ? done.exitCode !== undefined && done.exitCode !== 0
        ? 'failed'
        : 'completed'
      : 'running'
    results.push({
      stepIndex,
      taskId: done?.taskId ?? `${sessionId}/task-${stepIndex}`,
      ...((done?.toolCallId ?? step?.toolCallId)
        ? { toolCallId: done?.toolCallId ?? step?.toolCallId }
        : {}),
      title,
      ...(command ? { command } : {}),
      status,
      ...(startedAt !== undefined ? { startedAt } : {}),
      ...(done?.finishedAt !== undefined ? { finishedAt: done.finishedAt } : {}),
      ...(durationMs !== undefined ? { durationMs } : {}),
      ...(done?.exitCode !== undefined ? { exitCode: done.exitCode } : {}),
      hasLog,
      hasStepOutput
    })
  }

  return results.sort((a, b) => {
    const ta = a.startedAt ?? a.finishedAt ?? 0
    const tb = b.startedAt ?? b.finishedAt ?? 0
    if (ta !== tb) return ta - tb
    return a.stepIndex - b.stepIndex
  })
}

export async function readBrainTaskLog(
  home: string,
  sessionId: string,
  stepIndex: number
): Promise<BrainTaskLogResult> {
  if (!validStepIndex(stepIndex)) return { log: '', truncated: false, emptyReason: 'missing' }
  const sysDir = await findBrainSystemDir(home, sessionId)
  if (!sysDir) return { log: '', truncated: false, emptyReason: 'missing' }

  const taskPath = join(sysDir, 'tasks', `task-${stepIndex}.log`)
  const stepPath = join(sysDir, 'steps', String(stepIndex), 'output.txt')
  const taskFile = await readSafeFile(taskPath, TASK_LOG_LIMIT, 'tail')
  if (taskFile && taskFile.text.trim()) {
    return { log: maskText(taskFile.text), truncated: taskFile.truncated }
  }
  const stepFile = await readSafeFile(stepPath, TASK_LOG_LIMIT, 'tail')
  if (stepFile && stepFile.text.trim()) {
    return { log: maskText(stepFile.text), truncated: stepFile.truncated }
  }
  if (taskFile || stepFile) {
    return { log: '', truncated: false, emptyReason: 'empty' }
  }
  return { log: '', truncated: false, emptyReason: 'missing' }
}

/**
 * Restore per-turn durations (ms) by pairing each USER_INPUT step timestamp with the
 * latest subsequent non-USER_INPUT step before the next USER_INPUT.
 */
export async function restoreTurnDurations(
  home: string,
  sessionId: string
): Promise<(number | undefined)[]> {
  const sysDir = await findBrainSystemDir(home, sessionId)
  if (!sysDir) return []
  const transcript = await readSafeFile(
    join(sysDir, 'logs', 'transcript.jsonl'),
    TRANSCRIPT_LIMIT,
    'tail'
  )
  if (!transcript) return []

  const durations: (number | undefined)[] = []
  let turnStart: number | undefined
  let turnLast: number | undefined

  const flush = (): void => {
    if (turnStart === undefined) return
    durations.push(
      turnLast !== undefined && turnLast >= turnStart ? turnLast - turnStart : undefined
    )
    turnStart = undefined
    turnLast = undefined
  }

  for (const line of transcript.text.split(/\r?\n/)) {
    if (!line.trim()) continue
    const row = parseJson(line)
    if (!row) continue
    const ts = parseTimestamp(row.created_at)
    const isUser = row.type === 'USER_INPUT' || row.source === 'USER_EXPLICIT'
    if (isUser) {
      flush()
      turnStart = ts
    } else if (turnStart !== undefined && ts !== undefined && ts >= turnStart) {
      turnLast = ts
    }
  }
  flush()
  return durations
}
