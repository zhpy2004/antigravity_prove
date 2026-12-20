import { lstat, open, readdir, realpath } from 'node:fs/promises'
import { join, relative } from 'node:path'
import type { ActivitySubagentCounts, ActivitySubagentStep } from '../shared/activity'
import { maskText } from './mcp-mask'

const UUID_RE = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i
const PRODUCTS = ['antigravity-cli', 'antigravity'] as const
const TASK_FILE_RE = /^task-(\d{1,7})\.log$/i
const JSON_FILE_RE = /^[\w.-]+\.json$/i
const SUBAGENT_FILE_RE = /^([\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})\.json$/i
const TASK_LOG_LIMIT = 256 * 1024
const TRANSCRIPT_LIMIT = 2 * 1024 * 1024
const MESSAGE_LIMIT = 128 * 1024
const SUBAGENT_DESCRIPTOR_LIMIT = 64 * 1024
const SWARM_MEMBERS_LIMIT = 256 * 1024
const PROMPT_LIMIT = 8192
const MAX_MESSAGES = 200
const MAX_TASKS = 64
const MAX_SUBAGENTS = 64
const MAX_SWARM_MEMBERS = 64

export interface BrainSubagentEntry {
  id: string
  source: 'brain' | 'swarm'
  role: string
  subagentType?: string
  swarmMember?: string
  status: 'running' | 'completed' | 'failed' | 'idle'
  model?: string
  stepCount?: number
  startedAt?: number
  finishedAt?: number
  durationMs?: number
  spawnStepIndex?: number
  reply?: string
  hasDetail: boolean
}

export interface BrainSubagentDetailResult {
  prompt?: string
  model?: string
  steps: ActivitySubagentStep[]
  reply?: string
  emptyReason?: 'missing' | 'empty'
}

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

const KNOWN_MODEL_LABELS: Record<string, string> = {
  flash_lite: 'Gemini Flash Lite',
  flash: 'Gemini Flash',
  pro: 'Gemini Pro'
}

const MODEL_TIER_LABELS: Record<string, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'XHigh',
  none: 'None',
  max: 'Max'
}

function formatModelName(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  const lower = trimmed.toLowerCase()
  if (KNOWN_MODEL_LABELS[lower]) return KNOWN_MODEL_LABELS[lower]
  const m = /^(gemini|claude)-([a-z0-9-]+?)(?:-(low|medium|high|xhigh|none|max))?$/i.exec(trimmed)
  if (!m) return maskText(trimmed.slice(0, 80))
  const family = m[1][0].toUpperCase() + m[1].slice(1).toLowerCase()
  const body = m[2]
    .split('-')
    .filter((part) => !(family === 'Gemini' && part === '4'))
    .map((part) =>
      /^\d+$/.test(part) ? part : part[0].toUpperCase() + part.slice(1).toLowerCase()
    )
    .join(' ')
    .replace(/\b(\d+)\s+(\d+)\b/g, '$1.$2')
  const tier = m[3] ? ` (${MODEL_TIER_LABELS[m[3].toLowerCase()] ?? m[3]})` : ''
  return `${family} ${body}${tier}`.trim()
}

function stripPromptWrapper(raw: string): string {
  const reqMatch = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i.exec(raw)
  let body = reqMatch ? reqMatch[1] : raw
  body = body
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, '')
    .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/gi, '')
  return body.trim()
}

interface SubagentIdleInfo {
  idleAt?: number
  idleStepIndex?: number
  reply?: string
}

interface ParentInvokeInfo {
  model?: string
  prompt?: string
  createdAt?: number
}

interface ChildTranscriptSummary {
  prompt?: string
  model?: string
  stepCount: number
  firstTimestamp?: number
  lastTimestamp?: number
  hasRunningStep: boolean
  reawakenedAfter: (idle: SubagentIdleInfo) => boolean
  steps: ActivitySubagentStep[]
  reply?: string
}

type ToolGroupKind = keyof ActivitySubagentCounts

const READ_TOOLS = new Set([
  'read_file',
  'view_file',
  'list_dir',
  'read_resource',
  'list_resources',
  'view_file_outline',
  'view_code_item'
])
const SEARCH_TOOLS = new Set([
  'grep_search',
  'find_by_name',
  'search_web',
  'search_files',
  'glob',
  'code_search'
])
const EDIT_TOOLS = new Set([
  'edit_file',
  'write_file',
  'replace_file_content',
  'multi_replace_file_content',
  'delete_file'
])
const EXECUTE_TOOLS = new Set(['run_command', 'manage_task', 'execute_command'])

function shortFileName(raw: string): string {
  const cleaned = raw.trim().replace(/[\\/]+$/, '')
  const parts = cleaned.split(/[\\/]/)
  return parts[parts.length - 1] || cleaned
}

function classifyTool(name: string): ToolGroupKind {
  const key = name.trim().toLowerCase()
  if (READ_TOOLS.has(key)) return 'read'
  if (SEARCH_TOOLS.has(key)) return 'search'
  if (EDIT_TOOLS.has(key)) return 'edit'
  if (EXECUTE_TOOLS.has(key)) return 'execute'
  return 'other'
}

function formatGroupLabel(counts: ActivitySubagentCounts): string {
  const parts: string[] = []
  if (counts.read) parts.push(`read ${counts.read} ${counts.read === 1 ? 'file' : 'files'}`)
  if (counts.edit) parts.push(`edited ${counts.edit} ${counts.edit === 1 ? 'file' : 'files'}`)
  if (counts.search)
    parts.push(`searched ${counts.search} ${counts.search === 1 ? 'time' : 'times'}`)
  if (counts.execute)
    parts.push(`ran ${counts.execute} ${counts.execute === 1 ? 'command' : 'commands'}`)
  if (counts.other) parts.push(`used ${counts.other} ${counts.other === 1 ? 'tool' : 'tools'}`)
  if (!parts.length) return 'Completed steps'
  const joined = parts.join(', ')
  return joined[0].toUpperCase() + joined.slice(1)
}

function describeToolCall(kind: ToolGroupKind, args: Record<string, unknown>): string | undefined {
  if (kind === 'read' || kind === 'edit') {
    const rawPath =
      str(args.Path, 400) ??
      str(args.AbsolutePath, 400) ??
      str(args.TargetFile, 400) ??
      str(args.path, 400) ??
      str(args.DirectoryPath, 400) ??
      str(args.Uri, 400)
    if (!rawPath) return str(args.toolSummary, 160)
    const name = shortFileName(rawPath)
    const start = typeof args.StartLine === 'number' ? args.StartLine : undefined
    const end = typeof args.EndLine === 'number' ? args.EndLine : undefined
    if (start !== undefined && end !== undefined) return `${name} (L${start}–${end})`
    if (start !== undefined) return `${name} (L${start}+)`
    return name
  }
  if (kind === 'search') {
    return (
      str(args.Query, 180) ??
      str(args.query, 180) ??
      str(args.Pattern, 180) ??
      str(args.pattern, 180) ??
      str(args.toolSummary, 160)
    )
  }
  if (kind === 'execute') {
    return (
      str(args.toolSummary, 160) ??
      str(args.tool_summary, 160) ??
      str(args.CommandLine, 180) ??
      str(args.command, 180) ??
      str(args.Action, 80)
    )
  }
  return str(args.toolSummary, 160) ?? str(args.tool_summary, 160) ?? str(args.Prompt, 120)
}

function parseInvokeCall(row: Record<string, unknown>): ParentInvokeInfo | null {
  const toolCalls = Array.isArray(row.tool_calls) ? row.tool_calls : []
  for (const rawTc of toolCalls) {
    const tc = record(rawTc)
    if (tc.name !== 'invoke_subagent') continue
    let args = record(tc.args)
    if (typeof tc.argumentsJson === 'string') {
      const parsed = parseJson(tc.argumentsJson)
      if (parsed) args = { ...parsed, ...args }
    }
    const rawPrompt = typeof args.Prompt === 'string' ? args.Prompt : undefined
    return {
      model: str(args.Model, 80) ?? str(args.model, 80),
      prompt: rawPrompt ? maskText(rawPrompt.trim().slice(0, PROMPT_LIMIT)) : undefined,
      createdAt: parseTimestamp(row.created_at)
    }
  }
  return null
}

async function readParentInvokeSteps(sysDir: string): Promise<Map<number, ParentInvokeInfo>> {
  const map = new Map<number, ParentInvokeInfo>()
  const transcript = await readSafeFile(
    join(sysDir, 'logs', 'transcript.jsonl'),
    TRANSCRIPT_LIMIT,
    'tail'
  )
  if (!transcript) return map
  for (const line of transcript.text.split(/\r?\n/)) {
    if (!line.trim()) continue
    const row = parseJson(line)
    if (!row) continue
    const stepIndex = typeof row.step_index === 'number' ? row.step_index : undefined
    if (stepIndex === undefined || !validStepIndex(stepIndex)) continue
    const invoke = parseInvokeCall(row)
    if (invoke) map.set(stepIndex, invoke)
  }
  return map
}

const IDLE_RE = /Subagent\s+([\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})\s+has gone idle/i
const REPLY_RE = /most recent response:\s*([\s\S]*)$/i

async function readSubagentIdleMessages(sysDir: string): Promise<Map<string, SubagentIdleInfo>> {
  const map = new Map<string, SubagentIdleInfo>()
  const messagesDir = join(sysDir, 'messages')
  if (!(await isSafeDir(messagesDir))) return map
  let entries: string[]
  try {
    entries = (await readdir(messagesDir))
      .filter((name) => name.toLowerCase() !== 'read.json' && JSON_FILE_RE.test(name))
      .slice(0, MAX_MESSAGES)
  } catch {
    return map
  }
  for (const file of entries) {
    const data = await readSafeFile(join(messagesDir, file), MESSAGE_LIMIT, 'full')
    if (!data) continue
    const msg = parseJson(data.text)
    if (!msg) continue
    const content = typeof msg.content === 'string' ? msg.content : ''
    const idleMatch = IDLE_RE.exec(content)
    const meta = record(msg.sourceMetadata)
    const rawConvId = typeof meta.conversationId === 'string' ? meta.conversationId : idleMatch?.[1]
    if (!rawConvId || !UUID_RE.test(rawConvId)) continue
    if (!/has gone idle/i.test(content)) continue
    const convId = rawConvId.toLowerCase()
    const ts = parseTimestamp(msg.timestamp)
    const prev = map.get(convId)
    if (prev && prev.idleAt !== undefined && ts !== undefined && ts < prev.idleAt) continue
    const replyMatch = REPLY_RE.exec(content)
    const reply = replyMatch?.[1]?.trim()
      ? maskText(replyMatch[1].trim().slice(0, PROMPT_LIMIT))
      : undefined
    const stepIndex =
      typeof meta.stepIndex === 'number' && validStepIndex(meta.stepIndex)
        ? meta.stepIndex
        : undefined
    map.set(convId, { idleAt: ts, idleStepIndex: stepIndex, reply })
  }
  return map
}

const ACTIVE_STEP_TYPES = new Set([
  'USER_INPUT',
  'SYSTEM_MESSAGE',
  'PLANNER_RESPONSE',
  'RUN_COMMAND'
])

async function readChildTranscriptSummary(
  home: string,
  convId: string
): Promise<ChildTranscriptSummary | null> {
  const childSys = await findBrainSystemDir(home, convId)
  if (!childSys) return null
  const file = await readSafeFile(
    join(childSys, 'logs', 'transcript.jsonl'),
    TRANSCRIPT_LIMIT,
    'tail'
  )
  if (!file) return null

  const rows: Record<string, unknown>[] = []
  const steps: ActivitySubagentStep[] = []
  let pendingCounts: ActivitySubagentCounts | null = null
  let pendingDetails: string[] = []
  const flushGroup = (): void => {
    if (!pendingCounts) return
    steps.push({
      kind: 'group',
      label: formatGroupLabel(pendingCounts),
      counts: pendingCounts,
      details: pendingDetails.slice(0, 40)
    })
    pendingCounts = null
    pendingDetails = []
  }

  let prompt: string | undefined
  let model: string | undefined
  let stepCount = 0
  let firstTimestamp: number | undefined
  let lastTimestamp: number | undefined
  let hasRunningStep = false
  let lastAssistantText: string | undefined

  for (const line of file.text.split(/\r?\n/)) {
    if (!line.trim()) continue
    const row = parseJson(line)
    if (!row) continue
    rows.push(row)
    const ts = parseTimestamp(row.created_at)
    if (ts !== undefined) {
      if (firstTimestamp === undefined || ts < firstTimestamp) firstTimestamp = ts
      if (lastTimestamp === undefined || ts > lastTimestamp) lastTimestamp = ts
    }
    const type = typeof row.type === 'string' ? row.type.toUpperCase() : ''
    const status = typeof row.status === 'string' ? row.status.toUpperCase() : ''
    if (status === 'RUNNING') hasRunningStep = true
    if (!prompt && (type === 'USER_INPUT' || type === 'SYSTEM_MESSAGE')) {
      const content = typeof row.content === 'string' ? stripPromptWrapper(row.content) : ''
      if (content) prompt = maskText(content.slice(0, PROMPT_LIMIT))
    }
    if (!model && typeof row.model === 'string' && row.model.trim()) {
      model = formatModelName(row.model)
    }
    if (type === 'PLANNER_RESPONSE' || type === 'RUN_COMMAND') stepCount++
    if (type === 'PLANNER_RESPONSE') {
      const content = typeof row.content === 'string' ? row.content.trim() : ''
      if (content) {
        flushGroup()
        const safe = maskText(content.slice(0, PROMPT_LIMIT))
        steps.push({ kind: 'text', text: safe })
        lastAssistantText = safe
      }
      const toolCalls = Array.isArray(row.tool_calls) ? row.tool_calls : []
      for (const rawTc of toolCalls) {
        const tc = record(rawTc)
        const name = typeof tc.name === 'string' ? tc.name : ''
        if (!name) continue
        let args = record(tc.args)
        if (typeof tc.argumentsJson === 'string') {
          const parsed = parseJson(tc.argumentsJson)
          if (parsed) args = { ...parsed, ...args }
        }
        const kind = classifyTool(name)
        if (!pendingCounts) pendingCounts = {}
        pendingCounts[kind] = (pendingCounts[kind] ?? 0) + 1
        const detail = describeToolCall(kind, args)
        if (detail && !pendingDetails.includes(detail)) pendingDetails.push(detail)
      }
    } else if (type === 'RUN_COMMAND') {
      const args = extractCommandArgs(row)
      if (!pendingCounts) pendingCounts = {}
      pendingCounts.execute = (pendingCounts.execute ?? 0) + 1
      const detail = args.toolSummary ?? args.command
      if (detail && !pendingDetails.includes(detail)) pendingDetails.push(detail)
    }
  }
  flushGroup()
  if (stepCount === 0 && rows.length > 1) stepCount = rows.length - 1

  return {
    ...(prompt ? { prompt } : {}),
    ...(model ? { model } : {}),
    stepCount,
    ...(firstTimestamp !== undefined ? { firstTimestamp } : {}),
    ...(lastTimestamp !== undefined ? { lastTimestamp } : {}),
    hasRunningStep,
    steps,
    ...(lastAssistantText ? { reply: lastAssistantText } : {}),
    reawakenedAfter: (idle: SubagentIdleInfo): boolean => {
      for (const row of rows) {
        const type = typeof row.type === 'string' ? row.type.toUpperCase() : ''
        if (!ACTIVE_STEP_TYPES.has(type)) continue
        const stepIndex = typeof row.step_index === 'number' ? row.step_index : undefined
        const ts = parseTimestamp(row.created_at)
        if (idle.idleStepIndex !== undefined && stepIndex !== undefined) {
          if (stepIndex > idle.idleStepIndex) return true
          if (stepIndex === idle.idleStepIndex) continue
        }
        if (idle.idleAt !== undefined && ts !== undefined && ts > idle.idleAt) return true
      }
      return false
    }
  }
}

function terminalDescriptorStatus(rawState: unknown): 'completed' | 'failed' | undefined {
  if (typeof rawState !== 'string') return undefined
  const s = rawState.toUpperCase()
  if (s.includes('FAIL') || s.includes('KILL') || s.includes('ERROR')) return 'failed'
  if (s.includes('TERMINAT') || s.includes('DEAD') || s.includes('COMPLETE') || s.includes('DONE'))
    return 'completed'
  return undefined
}

function swarmMemberStatus(
  member: Record<string, unknown>,
  child: ChildTranscriptSummary | null
): BrainSubagentEntry['status'] {
  if (member.killed === true) return 'failed'
  const raw = typeof member.status === 'string' ? member.status.toLowerCase() : ''
  if (raw.includes('fail') || raw.includes('error') || raw.includes('stop')) return 'failed'
  if (child?.hasRunningStep) return 'running'
  if (
    raw.includes('work') ||
    raw.includes('run') ||
    raw.includes('active') ||
    raw.includes('start')
  )
    return 'running'
  if (raw.includes('done') || raw.includes('complete')) return 'completed'
  return 'idle'
}

async function readSwarmMembersFile(sysDir: string): Promise<[string, Record<string, unknown>][]> {
  const swarmDir = join(sysDir, 'swarm')
  if (!(await isSafeDir(swarmDir))) return []
  const raw = await readSafeFile(join(swarmDir, 'members.json'), SWARM_MEMBERS_LIMIT, 'full')
  if (!raw) return []
  const parsed = parseJson(raw.text)
  if (!parsed) return []
  return Object.entries(record(parsed.members))
    .slice(0, MAX_SWARM_MEMBERS)
    .map(([name, value]) => [name, record(value)])
}

export async function readBrainSubagents(
  home: string,
  sessionId: string
): Promise<BrainSubagentEntry[]> {
  const sysDir = await findBrainSystemDir(home, sessionId)
  if (!sysDir) return []

  const results: BrainSubagentEntry[] = []
  const seenConvIds = new Set<string>([sessionId.toLowerCase()])

  const subagentsDir = join(sysDir, 'subagents')
  if (await isSafeDir(subagentsDir)) {
    const [invokes, idleMap] = await Promise.all([
      readParentInvokeSteps(sysDir),
      readSubagentIdleMessages(sysDir)
    ])

    let entries: string[]
    try {
      entries = (await readdir(subagentsDir))
        .filter((name) => SUBAGENT_FILE_RE.test(name))
        .slice(0, MAX_SUBAGENTS)
    } catch {
      entries = []
    }

    for (const file of entries) {
      const filePath = join(subagentsDir, file)
      const raw = await readSafeFile(filePath, SUBAGENT_DESCRIPTOR_LIMIT, 'full')
      if (!raw) continue
      const desc = parseJson(raw.text)
      if (!desc) continue
      const convId = typeof desc.conversationId === 'string' ? desc.conversationId : ''
      if (!UUID_RE.test(convId)) continue
      const convKey = convId.toLowerCase()
      if (seenConvIds.has(convKey)) continue
      seenConvIds.add(convKey)

      const descriptor = record(desc.subagentDescriptor)
      const role = str(descriptor.role, 120) ?? str(descriptor.typeName, 80) ?? 'Subagent'
      const subagentType = str(descriptor.typeName, 80)
      const spawnStepIndex =
        typeof desc.spawnStepIndex === 'number' && validStepIndex(desc.spawnStepIndex)
          ? desc.spawnStepIndex
          : undefined
      const invoke = spawnStepIndex !== undefined ? invokes.get(spawnStepIndex) : undefined
      const idle = idleMap.get(convKey)
      const child = await readChildTranscriptSummary(home, convId)

      const terminal = terminalDescriptorStatus(desc.state)
      let status: BrainSubagentEntry['status']
      if (terminal) status = terminal
      else if (child?.hasRunningStep) status = 'running'
      else if (idle && !child?.reawakenedAfter(idle)) status = 'idle'
      else status = 'running'

      const startedAt =
        child?.firstTimestamp ??
        invoke?.createdAt ??
        Math.round(raw.meta.birthtimeMs > 0 ? raw.meta.birthtimeMs : raw.meta.mtimeMs)
      const finishedAt =
        status === 'running' ? undefined : (idle?.idleAt ?? child?.lastTimestamp ?? undefined)
      const durationMs =
        finishedAt !== undefined && startedAt !== undefined && finishedAt >= startedAt
          ? finishedAt - startedAt
          : undefined
      const model = child?.model ?? formatModelName(invoke?.model)
      const reply = status === 'running' ? undefined : (idle?.reply ?? child?.reply)

      results.push({
        id: `subagent:${convId}`,
        source: 'brain',
        role,
        ...(subagentType ? { subagentType } : {}),
        status,
        ...(model ? { model } : {}),
        ...(child && child.stepCount > 0 ? { stepCount: child.stepCount } : {}),
        ...(startedAt !== undefined ? { startedAt } : {}),
        ...(finishedAt !== undefined ? { finishedAt } : {}),
        ...(durationMs !== undefined ? { durationMs } : {}),
        ...(spawnStepIndex !== undefined ? { spawnStepIndex } : {}),
        ...(reply ? { reply } : {}),
        hasDetail: true
      })
    }
  }

  const swarmMembers = await readSwarmMembersFile(sysDir)
  for (const [rawName, member] of swarmMembers) {
    const memberKey = maskText(rawName.trim().slice(0, 80))
    if (!memberKey) continue
    const rawConvId = typeof member.conversation_id === 'string' ? member.conversation_id : ''
    const hasUuid = UUID_RE.test(rawConvId)
    if (hasUuid) {
      const convKey = rawConvId.toLowerCase()
      if (seenConvIds.has(convKey)) continue
      seenConvIds.add(convKey)
    }
    const child = hasUuid ? await readChildTranscriptSummary(home, rawConvId) : null
    const role = str(member.role, 120) ?? memberKey
    const status = swarmMemberStatus(member, child)
    const startedAt = child?.firstTimestamp
    const finishedAt = status === 'running' ? undefined : child?.lastTimestamp
    const durationMs =
      finishedAt !== undefined && startedAt !== undefined && finishedAt >= startedAt
        ? finishedAt - startedAt
        : undefined
    const reply = status === 'running' ? undefined : child?.reply

    // Never expose raw conversation_id in swarm Activity items.
    results.push({
      id: `swarm:${memberKey}`,
      source: 'swarm',
      role,
      swarmMember: memberKey,
      status,
      ...(child?.model ? { model: child.model } : {}),
      ...(child && child.stepCount > 0 ? { stepCount: child.stepCount } : {}),
      ...(startedAt !== undefined ? { startedAt } : {}),
      ...(finishedAt !== undefined ? { finishedAt } : {}),
      ...(durationMs !== undefined ? { durationMs } : {}),
      ...(reply ? { reply } : {}),
      hasDetail: Boolean(child)
    })
  }

  return results.sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0) || a.id.localeCompare(b.id))
}

export async function readBrainSubagentDetail(
  home: string,
  sessionId: string,
  targetId: string
): Promise<BrainSubagentDetailResult | null> {
  const sysDir = await findBrainSystemDir(home, sessionId)
  if (!sysDir) return null

  if (targetId.startsWith('swarm:')) {
    const memberName = targetId.slice('swarm:'.length)
    const members = await readSwarmMembersFile(sysDir)
    const match = members.find(([name]) => maskText(name.trim().slice(0, 80)) === memberName)
    if (!match) return null
    const convId = typeof match[1].conversation_id === 'string' ? match[1].conversation_id : ''
    if (!UUID_RE.test(convId) || convId.toLowerCase() === sessionId.toLowerCase()) {
      return { steps: [], emptyReason: 'missing' }
    }
    const child = await readChildTranscriptSummary(home, convId)
    if (!child) return { steps: [], emptyReason: 'empty' }
    return {
      ...(child.prompt ? { prompt: child.prompt } : {}),
      ...(child.model ? { model: child.model } : {}),
      steps: child.steps,
      ...(child.reply ? { reply: child.reply } : {})
    }
  }

  const convId = targetId.startsWith('subagent:') ? targetId.slice('subagent:'.length) : targetId
  if (!UUID_RE.test(convId)) return null
  const subagentsDir = join(sysDir, 'subagents')
  if (!(await isSafeDir(subagentsDir))) return null

  const rawDesc = await readSafeFile(
    join(subagentsDir, `${convId}.json`),
    SUBAGENT_DESCRIPTOR_LIMIT,
    'full'
  )
  const desc = rawDesc ? parseJson(rawDesc.text) : null
  if (!desc) return null
  const spawnStepIndex =
    typeof desc.spawnStepIndex === 'number' && validStepIndex(desc.spawnStepIndex)
      ? desc.spawnStepIndex
      : undefined
  const [invokes, idleMap, child] = await Promise.all([
    readParentInvokeSteps(sysDir),
    readSubagentIdleMessages(sysDir),
    readChildTranscriptSummary(home, convId)
  ])
  const invoke = spawnStepIndex !== undefined ? invokes.get(spawnStepIndex) : undefined
  const idle = idleMap.get(convId.toLowerCase())
  const prompt = child?.prompt ?? invoke?.prompt
  const model = child?.model ?? formatModelName(invoke?.model)
  const reply = idle?.reply ?? child?.reply
  return {
    ...(prompt ? { prompt } : {}),
    ...(model ? { model } : {}),
    steps: child?.steps ?? [],
    ...(reply ? { reply } : {}),
    ...(child || prompt || reply ? {} : { emptyReason: 'empty' })
  }
}
