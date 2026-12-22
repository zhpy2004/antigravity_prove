import { watch, type FSWatcher } from 'node:fs'
import { stripVTControlCharacters } from 'node:util'
import type { ActivityDetail, ActivityItem, ActivitySnapshot } from '../shared/activity'
import type { TerminalInfo } from '../shared/dev-workspace'
import type { HostBroadcast } from '../shared/ipc-contract'
import type { AcpToolCall, ManagerEvent } from '../shared/types'
import type { WorkRun } from '../shared/work'
import { ActivityClearStore, isValidActivityItemId } from './activity-clear-store'
import {
  UUID_RE,
  findBrainSystemDir,
  readBrainParentSnapshot,
  readBrainSubagentDetail,
  readBrainSubagents,
  readBrainTaskLog,
  readBrainTasks,
  type BrainParentSnapshot,
  type BrainSubagentEntry,
  type BrainTaskEntry
} from './brain-activity'
import { maskText } from './mcp-mask'

const DEFAULT_SYNC_DEBOUNCE_MS = 2000
const DEFAULT_POLL_INTERVAL_MS = 1200
const WATCH_DEBOUNCE_MS = 120
const MAX_OUTPUT_CHARS = 256 * 1024
const MAX_ACP_COMPLETED_PER_SESSION = 50

export interface ActivityServiceDeps {
  home?: string
  clearFilePath?: string
  clearStore?: ActivityClearStore
  emit: (event: HostBroadcast) => void
  workRuns?: (sessionId: string) => WorkRun[]
  devServers?: (sessionId: string) => TerminalInfo[]
  syncCommandDebounceMs?: number
  pollIntervalMs?: number
  /** Injectable for tests; defaults to node:fs watch. */
  watchDir?: (
    dir: string,
    opts: { recursive?: boolean },
    listener: () => void
  ) => Pick<FSWatcher, 'close' | 'on'>
}

interface AcpCommandRecord {
  toolCallId: string
  title: string
  command?: string
  status: 'pending' | 'in_progress' | 'completed' | 'failed'
  startedAt: number
  finishedAt?: number
  durationMs?: number
  exitCode?: number
  output?: string
  outputTruncated?: boolean
  promoted: boolean
  timer?: ReturnType<typeof setTimeout>
}

interface WatchHandle {
  watcher?: Pick<FSWatcher, 'close' | 'on'>
  pollTimer?: ReturnType<typeof setInterval>
  debounceTimer?: ReturnType<typeof setTimeout>
  dir: string
}

const normalizeCommand = (cmd: string | undefined): string =>
  cmd ? cmd.trim().replace(/\s+/g, ' ') : ''

const cleanField = (value: string, limit: number): string =>
  maskText(stripVTControlCharacters(value)).slice(0, limit)

function pruneCompletedCommands(commands: Map<string, AcpCommandRecord>): void {
  const completed: AcpCommandRecord[] = []
  for (const rec of commands.values()) {
    if (rec.promoted && rec.status !== 'pending' && rec.status !== 'in_progress') {
      completed.push(rec)
    }
  }
  if (completed.length <= MAX_ACP_COMPLETED_PER_SESSION) return
  completed.sort(
    (a, b) =>
      (a.finishedAt ?? a.startedAt) - (b.finishedAt ?? b.startedAt) ||
      a.toolCallId.localeCompare(b.toolCallId)
  )
  const excess = completed.length - MAX_ACP_COMPLETED_PER_SESSION
  for (let i = 0; i < excess; i++) {
    commands.delete(completed[i].toolCallId)
  }
}

function extractText(tc: AcpToolCall): string | undefined {
  if (typeof tc.rawOutput?.output === 'string') return tc.rawOutput.output
  if (!tc.content?.length) return undefined
  const text = tc.content
    .map((c) => {
      const b = c.type === 'content' ? c.content : c
      return b && b.type === 'text' ? b.text : ''
    })
    .join('')
  return text || undefined
}

function fingerprint(running: ActivityItem[], completed: ActivityItem[]): string {
  return JSON.stringify({ running, completed })
}

export class ActivityService {
  private readonly home?: string
  private readonly syncDebounceMs: number
  private readonly pollIntervalMs: number
  private readonly watchDir: NonNullable<ActivityServiceDeps['watchDir']>
  private readonly clearStore: ActivityClearStore
  private acpCommands = new Map<string, Map<string, AcpCommandRecord>>()
  private brainCache = new Map<string, BrainTaskEntry[]>()
  private subagentCache = new Map<string, BrainSubagentEntry[]>()
  private runningSessions = new Set<string>()
  private watchedSession: string | null = null
  private watchers = new Map<string, WatchHandle>()
  private watchEpochs = new Map<string, number>()
  private lastFingerprint = new Map<string, string>()
  private inFlightRefresh = new Map<string, Promise<void>>()
  private dirtyRefresh = new Set<string>()
  private disposed = false

  constructor(private deps: ActivityServiceDeps) {
    this.home = deps.home
    this.syncDebounceMs = deps.syncCommandDebounceMs ?? DEFAULT_SYNC_DEBOUNCE_MS
    this.pollIntervalMs = deps.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS
    this.watchDir = deps.watchDir ?? ((dir, opts, cb) => watch(dir, opts, cb))
    this.clearStore = deps.clearStore ?? new ActivityClearStore(deps.clearFilePath)
  }

  activeWatchCount(): number {
    return this.watchers.size
  }

  private shouldWatch(sessionId: string): boolean {
    return (
      !this.disposed && (this.watchedSession === sessionId || this.runningSessions.has(sessionId))
    )
  }

  private getSessionCommands(sessionId: string): Map<string, AcpCommandRecord> {
    let map = this.acpCommands.get(sessionId)
    if (!map) {
      map = new Map()
      this.acpCommands.set(sessionId, map)
    }
    return map
  }

  /** Called when the renderer opens or closes the Activity panel (or switches sessions). */
  async watch(sessionId: string | null): Promise<void> {
    this.watchedSession = sessionId
    await this.syncWatchers()
    if (sessionId && this.shouldWatch(sessionId)) await this.refresh(sessionId)
  }

  /** Hint from WorkService or DevWorkspace that desktop-managed runs or servers changed. */
  notifyChange(sessionId: string): void {
    if (this.disposed) return
    this.emitIfChanged(sessionId)
  }

  /** Called when agy restarts: cancels pending ACP timers, clears running turns, and syncs watchers. */
  resetAgent(): void {
    if (this.disposed) return
    const affected = new Set<string>([...this.runningSessions, ...this.acpCommands.keys()])
    this.runningSessions.clear()
    for (const sid of affected) this.finalizeSessionCommands(sid, true)
    void this.syncWatchers()
    for (const sid of affected) this.emitIfChanged(sid)
  }

  event(e: ManagerEvent): void {
    if (this.disposed) return
    const { sessionId } = e
    if (e.type === 'host') {
      if (e.event.kind === 'turn_start') {
        this.runningSessions.add(sessionId)
        void this.syncWatchers()
      } else if (
        e.event.kind === 'turn_end' ||
        e.event.kind === 'turn_error' ||
        e.event.kind === 'agent_exit'
      ) {
        this.runningSessions.delete(sessionId)
        const failed =
          e.event.kind === 'turn_error' ||
          e.event.kind === 'agent_exit' ||
          e.event.result.stopReason === 'cancelled'
        this.finalizeSessionCommands(sessionId, failed)
        void this.syncWatchers()
        this.emitIfChanged(sessionId)
      }
      return
    }
    if (e.type !== 'update') return
    const u = e.update
    if (u.sessionUpdate !== 'tool_call' && u.sessionUpdate !== 'tool_call_update') return
    const tc = u as AcpToolCall
    if (!isValidActivityItemId(tc.toolCallId)) return
    const existing = this.acpCommands.get(sessionId)?.get(tc.toolCallId)
    const isCommand = existing !== undefined || tc.kind === 'execute' || tc.name === 'run_command'
    if (!isCommand) return
    const commands = this.getSessionCommands(sessionId)

    const now = Date.now()
    const rawCmd =
      (typeof tc.rawInput?.CommandLine === 'string' && tc.rawInput.CommandLine) ||
      (typeof tc.rawInput?.command === 'string' && tc.rawInput.command) ||
      (typeof tc.args?.CommandLine === 'string' && tc.args.CommandLine) ||
      (typeof tc.args?.command === 'string' && tc.args.command) ||
      undefined
    const rawSummary =
      (typeof tc.args?.toolSummary === 'string' && tc.args.toolSummary) ||
      (typeof tc.rawInput?.toolSummary === 'string' && tc.rawInput.toolSummary) ||
      undefined
    const command = rawCmd ? cleanField(rawCmd, 400) : existing?.command
    const title = rawSummary
      ? cleanField(rawSummary, 200)
      : existing?.title || (tc.title ? cleanField(tc.title, 200) : command || 'Command')

    const record: AcpCommandRecord = existing ?? {
      toolCallId: tc.toolCallId,
      title,
      command,
      status: 'pending',
      startedAt: now,
      promoted: false
    }
    record.title = title
    if (command) record.command = command
    if (tc.status) record.status = tc.status
    const output = extractText(tc)
    if (output !== undefined) {
      const masked = maskText(stripVTControlCharacters(output))
      record.output = masked.length > MAX_OUTPUT_CHARS ? masked.slice(-MAX_OUTPUT_CHARS) : masked
    }
    if (tc.outputTruncated) record.outputTruncated = true
    if (typeof tc.rawOutput?.exit_code === 'number') record.exitCode = tc.rawOutput.exit_code
    commands.set(tc.toolCallId, record)

    if (record.status === 'pending' || record.status === 'in_progress') {
      if (!record.promoted && !record.timer) {
        const timer = setTimeout(() => {
          record.timer = undefined
          if (this.disposed) return
          if (record.status === 'pending' || record.status === 'in_progress') {
            record.promoted = true
            this.emitIfChanged(sessionId)
          }
        }, this.syncDebounceMs)
        timer.unref?.()
        record.timer = timer
      }
      return
    }

    if (record.timer) {
      clearTimeout(record.timer)
      record.timer = undefined
    }
    if (record.promoted) {
      record.finishedAt = now
      record.durationMs = Math.max(0, now - record.startedAt)
      pruneCompletedCommands(commands)
      this.emitIfChanged(sessionId)
    } else {
      commands.delete(tc.toolCallId)
    }
  }

  private finalizeSessionCommands(sessionId: string, failed: boolean): void {
    const commands = this.acpCommands.get(sessionId)
    if (!commands) return
    const now = Date.now()
    for (const [id, rec] of commands) {
      if (rec.status !== 'pending' && rec.status !== 'in_progress') continue
      if (rec.timer) {
        clearTimeout(rec.timer)
        rec.timer = undefined
      }
      if (rec.promoted) {
        rec.status = failed ? 'failed' : 'completed'
        rec.finishedAt = now
        rec.durationMs = Math.max(0, now - rec.startedAt)
      } else {
        commands.delete(id)
      }
    }
    pruneCompletedCommands(commands)
  }

  private async loadBrainCache(sessionId: string): Promise<BrainParentSnapshot | null> {
    if (!this.home) return null
    const parent = await readBrainParentSnapshot(this.home, sessionId)
    if (this.disposed) return null
    const [tasks, subagents] = await Promise.all([
      readBrainTasks(this.home, sessionId, parent),
      readBrainSubagents(this.home, sessionId, parent)
    ])
    if (this.disposed) return null
    this.brainCache.set(sessionId, tasks)
    this.subagentCache.set(sessionId, subagents)
    return parent
  }

  async list(sessionId: string): Promise<ActivitySnapshot> {
    await this.loadBrainCache(sessionId)
    return this.project(sessionId)
  }

  async clear(sessionId: string, itemId?: string): Promise<ActivitySnapshot> {
    await this.loadBrainCache(sessionId)
    const raw = this.projectRaw(sessionId)
    const changed =
      itemId !== undefined
        ? this.clearStore.dismissItem(sessionId, itemId, raw.running, raw.completed)
        : this.clearStore.clearAll(sessionId, raw.completed)
    const snap = this.filterSnapshot(raw)
    if (changed) {
      this.lastFingerprint.set(sessionId, fingerprint(snap.running, snap.completed))
      this.deps.emit({ type: 'activity', sessionId })
    }
    return snap
  }

  forgetSession(sessionId: string): void {
    if (this.disposed) return
    const commands = this.acpCommands.get(sessionId)
    if (commands) {
      for (const rec of commands.values()) {
        if (rec.timer) {
          clearTimeout(rec.timer)
          rec.timer = undefined
        }
      }
      this.acpCommands.delete(sessionId)
    }
    this.brainCache.delete(sessionId)
    this.subagentCache.delete(sessionId)
    this.lastFingerprint.delete(sessionId)
    this.runningSessions.delete(sessionId)
    this.dirtyRefresh.delete(sessionId)
    if (this.watchedSession === sessionId) this.watchedSession = null
    this.stopWatcher(sessionId)
    this.watchEpochs.delete(sessionId)
    try {
      this.clearStore.removeSession(sessionId)
    } catch {
      /* do not fail conversation deletion if watermark file is locked */
    }
  }

  async detail(sessionId: string, itemId: string): Promise<ActivityDetail | null> {
    const parent = await this.loadBrainCache(sessionId)
    const raw = this.projectRaw(sessionId)
    const item = [...raw.running, ...raw.completed].find((it) => it.id === itemId)
    if (!item) return null

    if (item.kind === 'subagent' && (item.source === 'brain' || item.source === 'swarm')) {
      if (!this.home) return { item, emptyReason: 'missing' }
      const result = await readBrainSubagentDetail(this.home, sessionId, itemId, parent)
      if (!result) return { item, emptyReason: 'missing' }
      return {
        item,
        ...(result.prompt ? { prompt: result.prompt } : {}),
        ...(result.model ? { model: result.model } : {}),
        steps: result.steps,
        ...(result.reply ? { reply: result.reply } : {}),
        ...(result.emptyReason ? { emptyReason: result.emptyReason } : {})
      }
    }
    if (item.source === 'brain' && item.stepIndex !== undefined && this.home) {
      const result = await readBrainTaskLog(this.home, sessionId, item.stepIndex)
      return {
        item,
        log: result.log,
        truncated: result.truncated,
        ...(result.emptyReason ? { emptyReason: result.emptyReason } : {})
      }
    }
    if (item.source === 'acp') {
      const rec = this.acpCommands.get(sessionId)?.get(itemId.slice('acp:'.length))
      const log = rec?.output ?? ''
      return {
        item,
        log,
        truncated: rec?.outputTruncated ?? false,
        ...(log ? {} : { emptyReason: 'empty' })
      }
    }
    if (item.source === 'desktop') {
      const runId = itemId.slice('desktop:'.length)
      const run = (this.deps.workRuns?.(sessionId) ?? []).find((r) => r.id === runId)
      const log = run?.output ? maskText(stripVTControlCharacters(run.output)) : ''
      if (item.kind === 'subagent') {
        const isRunning = item.status === 'running'
        const prompt = run?.prompt ? cleanField(run.prompt, 8192) : undefined
        return {
          item,
          log,
          ...(prompt ? { prompt } : {}),
          steps: isRunning && log ? [{ kind: 'text', text: log }] : [],
          ...(!isRunning && log ? { reply: log } : {}),
          ...(log || prompt ? {} : { emptyReason: 'empty' })
        }
      }
      return { item, log, ...(log ? {} : { emptyReason: 'empty' }) }
    }
    if (item.source === 'server') {
      const serverId = itemId.slice('server:'.length)
      const srv = (this.deps.devServers?.(sessionId) ?? []).find((t) => t.id === serverId)
      const log = srv?.output ? maskText(stripVTControlCharacters(srv.output)) : ''
      return { item, log, ...(log ? {} : { emptyReason: 'empty' }) }
    }
    return { item, log: '', emptyReason: 'missing' }
  }

  private filterSnapshot(raw: ActivitySnapshot): ActivitySnapshot {
    return {
      ...raw,
      completed: this.clearStore.filterCompleted(raw.sessionId, raw.completed)
    }
  }

  private project(sessionId: string): ActivitySnapshot {
    return this.filterSnapshot(this.projectRaw(sessionId))
  }

  private projectRaw(sessionId: string): ActivitySnapshot {
    const running: ActivityItem[] = []
    const completed: ActivityItem[] = []

    const brainTasks = this.brainCache.get(sessionId) ?? []
    const brainCommands = new Set<string>()
    const brainToolCallIds = new Set<string>()

    for (const task of brainTasks) {
      if (task.toolCallId) brainToolCallIds.add(task.toolCallId)
      const norm = normalizeCommand(task.command)
      if (norm && (task.status === 'running' || !task.toolCallId)) brainCommands.add(norm)
      const item: ActivityItem = {
        kind: 'task',
        source: 'brain',
        id: `brain:${task.stepIndex}`,
        title: task.title,
        ...(task.command ? { command: task.command } : {}),
        status: task.status,
        ...(task.startedAt !== undefined ? { startedAt: task.startedAt } : {}),
        ...(task.finishedAt !== undefined ? { finishedAt: task.finishedAt } : {}),
        ...(task.durationMs !== undefined ? { durationMs: task.durationMs } : {}),
        ...(task.exitCode !== undefined ? { exitCode: task.exitCode } : {}),
        taskId: task.taskId,
        ...(task.toolCallId ? { toolCallId: task.toolCallId } : {}),
        stepIndex: task.stepIndex,
        hasDetail: true
      }
      if (task.status === 'running') running.push(item)
      else completed.push(item)
    }

    for (const sub of this.subagentCache.get(sessionId) ?? []) {
      const item: ActivityItem = {
        kind: 'subagent',
        source: sub.source,
        id: sub.id,
        title: sub.role,
        role: sub.role,
        ...(sub.subagentType ? { subagentType: sub.subagentType } : {}),
        ...(sub.swarmMember ? { swarmMember: sub.swarmMember } : {}),
        ...(sub.model ? { model: sub.model } : {}),
        ...(sub.stepCount !== undefined ? { stepCount: sub.stepCount } : {}),
        status: sub.status,
        ...(sub.startedAt !== undefined ? { startedAt: sub.startedAt } : {}),
        ...(sub.finishedAt !== undefined ? { finishedAt: sub.finishedAt } : {}),
        ...(sub.durationMs !== undefined ? { durationMs: sub.durationMs } : {}),
        ...(sub.spawnStepIndex !== undefined ? { stepIndex: sub.spawnStepIndex } : {}),
        hasDetail: sub.hasDetail
      }
      if (sub.status === 'running') running.push(item)
      else completed.push(item)
    }

    const commands = this.acpCommands.get(sessionId)
    if (commands) {
      for (const rec of commands.values()) {
        if (!rec.promoted) continue
        if (brainToolCallIds.has(rec.toolCallId)) continue
        const isRunning = rec.status === 'pending' || rec.status === 'in_progress'
        const norm = normalizeCommand(rec.command)
        if (norm && brainCommands.has(norm)) continue
        const item: ActivityItem = {
          kind: 'task',
          source: 'acp',
          id: `acp:${rec.toolCallId}`,
          title: rec.title,
          ...(rec.command ? { command: rec.command } : {}),
          status: isRunning ? 'running' : rec.status === 'failed' ? 'failed' : 'completed',
          startedAt: rec.startedAt,
          ...(rec.finishedAt !== undefined ? { finishedAt: rec.finishedAt } : {}),
          ...(rec.durationMs !== undefined ? { durationMs: rec.durationMs } : {}),
          ...(rec.exitCode !== undefined ? { exitCode: rec.exitCode } : {}),
          hasDetail: true
        }
        if (isRunning) running.push(item)
        else completed.push(item)
      }
    }

    for (const run of this.deps.workRuns?.(sessionId) ?? []) {
      if (run.id === sessionId) continue
      const isRunning = run.status === 'running' || run.status === 'starting'
      const item: ActivityItem = {
        kind: run.review || run.schedule ? 'task' : 'subagent',
        source: 'desktop',
        id: `desktop:${run.id}`,
        title: maskText(run.title),
        status: isRunning ? 'running' : run.status === 'done' ? 'completed' : 'failed',
        startedAt: run.time,
        ...(run.end !== undefined ? { finishedAt: run.end } : {}),
        ...(run.end !== undefined && run.end >= run.time ? { durationMs: run.end - run.time } : {}),
        hasDetail: true
      }
      if (isRunning) running.push(item)
      else completed.push(item)
    }

    for (const srv of this.deps.devServers?.(sessionId) ?? []) {
      if (!srv.profile) continue
      const isRunning = srv.code === undefined
      const item: ActivityItem = {
        kind: 'task',
        source: 'server',
        id: `server:${srv.id}`,
        title: maskText(srv.title),
        ...(srv.url ? { subtitle: maskText(stripVTControlCharacters(srv.url)) } : {}),
        status: isRunning ? 'running' : srv.code === 0 ? 'completed' : 'failed',
        ...(srv.started !== undefined ? { startedAt: srv.started } : {}),
        ...(srv.ended !== undefined ? { finishedAt: srv.ended } : {}),
        ...(srv.started !== undefined && srv.ended !== undefined && srv.ended >= srv.started
          ? { durationMs: srv.ended - srv.started }
          : {}),
        ...(srv.code !== undefined ? { exitCode: srv.code } : {}),
        hasDetail: true
      }
      if (isRunning) running.push(item)
      else completed.push(item)
    }

    running.sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0) || a.id.localeCompare(b.id))
    completed.sort(
      (a, b) =>
        (b.finishedAt ?? b.startedAt ?? 0) - (a.finishedAt ?? a.startedAt ?? 0) ||
        a.id.localeCompare(b.id)
    )
    return { sessionId, running, completed, updatedAt: Date.now() }
  }

  private emitIfChanged(sessionId: string): void {
    const snap = this.project(sessionId)
    const fp = fingerprint(snap.running, snap.completed)
    if (this.lastFingerprint.get(sessionId) === fp) return
    this.lastFingerprint.set(sessionId, fp)
    this.deps.emit({ type: 'activity', sessionId })
  }

  private async refresh(sessionId: string): Promise<void> {
    if (this.disposed) return
    const existing = this.inFlightRefresh.get(sessionId)
    if (existing) {
      this.dirtyRefresh.add(sessionId)
      return existing
    }
    const run = (async () => {
      try {
        do {
          this.dirtyRefresh.delete(sessionId)
          if (this.disposed) return
          if (this.home) {
            await this.loadBrainCache(sessionId)
            if (this.disposed) return
          }
          this.emitIfChanged(sessionId)
        } while (this.dirtyRefresh.has(sessionId) && !this.disposed)
      } finally {
        this.inFlightRefresh.delete(sessionId)
        this.dirtyRefresh.delete(sessionId)
      }
    })()
    this.inFlightRefresh.set(sessionId, run)
    return run
  }

  private async syncWatchers(): Promise<void> {
    const desired = new Set<string>()
    if (!this.disposed) {
      if (this.watchedSession) desired.add(this.watchedSession)
      for (const sid of this.runningSessions) desired.add(sid)
    }
    for (const sid of [...this.watchers.keys()]) {
      if (!desired.has(sid)) this.stopWatcher(sid)
    }
    if (!this.home) return
    await Promise.all([...desired].map((sid) => this.ensureWatcher(sid)))
  }

  private async ensureWatcher(sessionId: string): Promise<void> {
    if (!this.home || !this.shouldWatch(sessionId)) return
    if (this.watchers.has(sessionId)) return
    const epoch = (this.watchEpochs.get(sessionId) ?? 0) + 1
    this.watchEpochs.set(sessionId, epoch)
    const sysDir = await findBrainSystemDir(this.home, sessionId)
    if (!this.shouldWatch(sessionId) || this.watchEpochs.get(sessionId) !== epoch) return
    if (this.watchers.has(sessionId)) return
    if (!sysDir && (!UUID_RE.test(sessionId) || !this.runningSessions.has(sessionId))) return

    const handle: WatchHandle = { dir: sysDir ?? '' }
    if (sysDir) {
      const scheduleRefresh = (): void => {
        if (handle.debounceTimer || this.disposed || this.watchers.get(sessionId) !== handle) return
        handle.debounceTimer = setTimeout(() => {
          handle.debounceTimer = undefined
          if (this.disposed || this.watchers.get(sessionId) !== handle) return
          void this.refresh(sessionId)
        }, WATCH_DEBOUNCE_MS)
        handle.debounceTimer.unref?.()
      }
      try {
        handle.watcher = this.watchDir(sysDir, { recursive: true }, scheduleRefresh)
        handle.watcher.on?.('error', () => {})
      } catch {
        try {
          handle.watcher = this.watchDir(sysDir, {}, scheduleRefresh)
          handle.watcher.on?.('error', () => {})
        } catch {
          handle.watcher = undefined
        }
      }
    }
    handle.pollTimer = setInterval(() => {
      if (!this.shouldWatch(sessionId) || this.watchers.get(sessionId) !== handle) {
        if (this.watchers.get(sessionId) === handle) this.stopWatcher(sessionId)
        return
      }
      void this.refresh(sessionId)
    }, this.pollIntervalMs)
    handle.pollTimer.unref?.()
    this.watchers.set(sessionId, handle)
  }

  private stopWatcher(sessionId: string): void {
    this.watchEpochs.set(sessionId, (this.watchEpochs.get(sessionId) ?? 0) + 1)
    const handle = this.watchers.get(sessionId)
    if (!handle) return
    this.watchers.delete(sessionId)
    if (handle.debounceTimer) clearTimeout(handle.debounceTimer)
    if (handle.pollTimer) clearInterval(handle.pollTimer)
    try {
      handle.watcher?.close()
    } catch {
      /* ignore close failures */
    }
  }

  dispose(): void {
    this.disposed = true
    for (const sid of [...this.watchers.keys()]) this.stopWatcher(sid)
    for (const commands of this.acpCommands.values()) {
      for (const rec of commands.values()) {
        if (rec.timer) {
          clearTimeout(rec.timer)
          rec.timer = undefined
        }
      }
    }
    this.runningSessions.clear()
    this.watchedSession = null
    this.acpCommands.clear()
    this.brainCache.clear()
    this.subagentCache.clear()
    this.lastFingerprint.clear()
    this.dirtyRefresh.clear()
    this.inFlightRefresh.clear()
  }
}
