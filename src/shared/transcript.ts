// Pure reducer: ACP session updates + host events → SessionView.
// Never mutates its input. Phase 1 report wins over the design spec: the plan box's
// only source is the host `update_plan` tool, so native ACP `plan` updates are ignored.
import { desktopToolHint } from './desktop-tools'
import { normalizeAgyPath } from './paths'
import { parseResetIn } from './agy-cli-data'
import type {
  AcpSessionUpdate,
  AcpToolCall,
  ConfigOption,
  HostEvent,
  SessionView,
  ToolItem,
  ToolKind,
  ToolStatus,
  TranscriptItem
} from './types'

export function emptyView(sessionId: string, init: Partial<SessionView> = {}): SessionView {
  return {
    sessionId,
    items: [],
    plan: [],
    wrapup: null,
    usage: null,
    running: false,
    configOptions: [],
    commands: [],
    exited: false,
    ...init
  }
}

const nextId = (v: SessionView, prefix: string): string => `${prefix}-${v.items.length}`

function appendText(
  v: SessionView,
  type: 'agent' | 'thought',
  text: string,
  wakeup?: boolean
): SessionView {
  const last = v.items.at(-1)
  if (last && last.type === type && !!last.wakeup === !!wakeup) {
    return { ...v, items: [...v.items.slice(0, -1), { ...last, text: last.text + text }] }
  }
  return {
    ...v,
    items: [...v.items, { type, id: nextId(v, type), text, ...(wakeup ? { wakeup: true } : {}) }]
  }
}

function appendUserChunk(v: SessionView, text: string): SessionView {
  const last = v.items.at(-1)
  if (last && last.type === 'user') {
    // Live echo of the prompt the host just sent: swallow it instead of duplicating.
    if (last.echo !== undefined && last.text.startsWith(last.echo + text)) {
      return { ...v, items: [...v.items.slice(0, -1), { ...last, echo: last.echo + text }] }
    }
    if (last.echo === undefined) {
      return { ...v, items: [...v.items.slice(0, -1), { ...last, text: last.text + text }] }
    }
  }
  return { ...v, items: [...v.items, { type: 'user', id: nextId(v, 'user'), text }] }
}

function mergeTool(v: SessionView, tc: AcpToolCall, now?: number, wakeup?: boolean): SessionView {
  const idx = v.items.findIndex((i) => i.type === 'tool' && i.id === tc.toolCallId)
  const prev: ToolItem =
    idx >= 0
      ? (v.items[idx] as ToolItem)
      : {
          type: 'tool',
          id: tc.toolCallId,
          name: 'tool',
          kind: 'other',
          status: 'pending',
          title: '',
          paths: [],
          diffs: [],
          ...(wakeup ? { wakeup: true } : {})
        }

  const next: ToolItem = { ...prev }
  if (tc.name) next.name = tc.name
  else if (idx < 0 && tc.title) next.name = tc.title
  if (tc.kind) next.kind = tc.kind as ToolKind
  if (tc.status) next.status = tc.status as ToolStatus
  if (next.status === 'completed' || next.status === 'failed') delete next.startedAt
  else if (v.running && now !== undefined) next.startedAt ??= now
  if (tc.title) next.title = tc.title
  const summary = (tc.args?.toolSummary ?? tc.rawInput?.toolSummary) as unknown
  if (typeof summary === 'string' && summary) next.summary = summary
  if (tc.rawInput && Object.keys(tc.rawInput).length) next.rawInput = tc.rawInput
  if (
    next.desktopTool !== false &&
    (next.name === 'call_mcp_tool' || (!tc.name && tc.title === next.name))
  ) {
    // Preserve just the classification, not the wrapper's full argument payload.
    const hint = desktopToolHint({ ...tc, name: next.name, summary: next.summary })
    if (hint !== undefined) next.desktopTool = hint
  }
  if (tc.locations?.length) {
    const paths = new Set(prev.paths)
    for (const l of tc.locations) paths.add(normalizeAgyPath(l.path))
    next.paths = [...paths]
  }
  if (tc.content?.length) {
    const diffs = tc.content
      .filter((c): c is Extract<typeof c, { type: 'diff' }> => c.type === 'diff')
      .map((d) => ({
        path: normalizeAgyPath(d.path),
        ...(d.oldText !== undefined ? { oldText: d.oldText } : {}),
        newText: d.newText
      }))
    if (diffs.length) next.diffs = diffs
    const blocks = tc.content.map((c) => (c.type === 'content' ? c.content : c))
    const images = blocks.filter((c) => c?.type === 'image')
    if (images.length) next.images = images
    const text = blocks.map((c) => (c?.type === 'text' ? c.text : '')).join('')
    if (text) next.output = text
  }
  if (tc.outputTruncated) next.outputTruncated = true
  if (tc.imagesOmitted) next.imagesOmitted = true
  if (tc.rawOutput) {
    if (typeof tc.rawOutput.output === 'string') next.output = tc.rawOutput.output
    if (typeof tc.rawOutput.exit_code === 'number') next.exitCode = tc.rawOutput.exit_code
  }

  const items = idx >= 0 ? v.items.map((it, i) => (i === idx ? next : it)) : [...v.items, next]
  return { ...v, items }
}

export function applyUpdate(
  v: SessionView,
  u: AcpSessionUpdate,
  now?: number,
  wakeup?: boolean
): SessionView {
  switch (u.sessionUpdate) {
    case 'agent_message_chunk':
    case 'agent_thought_chunk':
    case 'user_message_chunk': {
      const text = (u as { content?: { text?: unknown } }).content?.text
      if (typeof text !== 'string') return v
      if (u.sessionUpdate === 'user_message_chunk') return appendUserChunk(v, text)
      return appendText(
        v,
        u.sessionUpdate === 'agent_message_chunk' ? 'agent' : 'thought',
        text,
        wakeup
      )
    }
    case 'tool_call':
    case 'tool_call_update':
      return mergeTool(v, u as AcpToolCall, now, wakeup)
    case 'usage_update': {
      const { used, size } = u as { used: number; size: number }
      return { ...v, usage: { used, size } }
    }
    case 'session_info_update': {
      const title = (u as { title?: unknown }).title
      return !v.fork && typeof title === 'string' ? { ...v, title } : v
    }
    case 'available_commands_update':
      return {
        ...v,
        commands: [
          ...((u as { availableCommands?: SessionView['commands'] }).availableCommands ?? [])
        ]
      }
    case 'config_option_update':
      return {
        ...v,
        configOptions: [...((u as { configOptions?: ConfigOption[] }).configOptions ?? [])]
      }
    case 'current_mode_update': {
      const mode = (u as { currentModeId?: string }).currentModeId
      if (!mode) return v
      return {
        ...v,
        configOptions: v.configOptions.map((o) =>
          o.id === 'mode' ? { ...o, currentValue: mode } : o
        )
      }
    }
    default:
      return v // includes native ACP `plan`
  }
}

function patchItem(
  v: SessionView,
  id: string,
  type: TranscriptItem['type'],
  patch: Record<string, unknown>
): SessionView {
  const idx = v.items.findIndex((i) => i.type === type && i.id === id)
  if (idx < 0) return v
  return {
    ...v,
    items: v.items.map((it, i) => (i === idx ? ({ ...it, ...patch } as TranscriptItem) : it))
  }
}

// A cancelled turn need not receive a final tool update. Never restart these
// timers on tab switches or subsequent turns.
function stopTimers(items: TranscriptItem[]): TranscriptItem[] {
  return items.map((it) =>
    it.type === 'tool' && it.startedAt !== undefined ? { ...it, startedAt: undefined } : it
  )
}

export function applyHostEvent(v: SessionView, e: HostEvent): SessionView {
  switch (e.kind) {
    case 'fork_history': {
      // Arrives before ACP replays the branch's own messages. Never replay old tools or approvals.
      const items: TranscriptItem[] = []
      for (const [i, turn] of e.turns.entries()) {
        items.push({
          id: 'fork-user-' + i,
          type: 'user',
          text: turn.user + (turn.files?.length ? '\n' + turn.files.join(', ') : '')
        })
        if (turn.assistant)
          items.push({ id: 'fork-agent-' + i, type: 'agent', text: turn.assistant })
        if (turn.interrupted)
          items.push({ id: 'fork-interrupted-' + i, type: 'notice', text: 'Interrupted' })
      }
      return { ...v, title: e.title, fork: e.fork, forkShortened: e.shortened, items }
    }
    case 'workspace_scope':
      return {
        ...v,
        additionalDirectories: e.additionalDirectories.length
          ? [...e.additionalDirectories]
          : undefined
      }
    case 'turn_start':
      return {
        ...v,
        running: true,
        wrapup: null,
        plan: [], // a new turn starts without the previous turn's plan
        items: [
          ...v.items,
          {
            type: 'user',
            id: nextId(v, 'user'),
            text: e.text,
            echo: '',
            ...(e.attachments?.length ? { attachments: e.attachments } : {})
          }
        ]
      }
    case 'notice':
      return {
        ...v,
        items: [...v.items, { type: 'notice', id: nextId(v, 'notice'), text: e.text }]
      }
    case 'turn_end': {
      const items = stopTimers(v.items)
      if (e.durationMs !== undefined && v.running) {
        for (let i = items.length - 1; i >= 0; i--) {
          const prompt = items[i]
          if (prompt.type !== 'user') continue
          items[i] = { ...prompt, durationMs: e.durationMs }
          break
        }
      }
      const ended = { ...v, running: false, items }
      if (e.result.stopReason !== 'cancelled') return ended
      return {
        ...ended,
        items: [...ended.items, { type: 'notice', id: nextId(v, 'notice'), text: 'Interrupted' }]
      }
    }
    case 'turn_durations': {
      const userIndices: number[] = []
      for (let i = 0; i < v.items.length; i++) {
        if (v.items[i].type === 'user') userIndices.push(i)
      }
      if (userIndices.length !== e.durations.length) return v
      let changed = false
      const items = v.items.slice()
      for (let i = 0; i < userIndices.length; i++) {
        const idx = userIndices[i]
        const item = items[idx]
        const d = e.durations[i]
        if (item.type !== 'user' || item.durationMs !== undefined || d === undefined) continue
        items[idx] = { ...item, durationMs: d }
        changed = true
      }
      return changed ? { ...v, items } : v
    }
    case 'plan':
      return { ...v, plan: e.steps.map((s) => ({ ...s })) }
    case 'wrapup':
      return { ...v, wrapup: { recap: e.recap, actions: e.actions.map((a) => ({ ...a })) } }
    case 'ask':
      // Re-sent after a reload for open deferred asks: keep the existing card, never a second one.
      if (v.items.some((i) => i.type === 'ask' && i.id === e.askId)) return v
      return { ...v, items: [...v.items, { type: 'ask', id: e.askId, questions: e.questions }] }
    case 'ask_resolved':
      return patchItem(v, e.askId, 'ask', { answers: e.answers })
    case 'ask_deferred':
      return patchItem(v, e.askId, 'ask', { deferred: true })
    case 'permission':
      return {
        ...v,
        items: [
          ...v.items,
          {
            type: 'permission',
            id: e.requestKey,
            params: e.params,
            resolution: e.autoApproved ? 'auto' : undefined,
            ...(e.wakeup ? { wakeup: true } : {})
          }
        ]
      }
    case 'permission_resolved':
      return patchItem(v, e.requestKey, 'permission', { resolution: e.resolution })
    case 'wakeup':
      return v
    case 'agent_exit':
      return { ...v, exited: true, running: false, items: stopTimers(v.items) }
    case 'turn_error': {
      // "Resets in 147h10m53s" is relative to now: fix it to a time while we still know now.
      const resetAt = parseResetIn(e.message, Date.now())
      return {
        ...v,
        running: false,
        items: [
          ...stopTimers(v.items),
          {
            type: 'notice',
            id: nextId(v, 'notice'),
            text: `Error: ${e.message}`,
            ...(resetAt !== null ? { resetAt } : {})
          }
        ]
      }
    }
    case 'reload': {
      if (e.phase === 'start') {
        if (e.mode === 'resume') {
          return {
            ...v,
            loading: false,
            applying: true,
            beforeReload: v.beforeReload ?? v
          }
        }
        // agy replays the whole history on session/load: start from an empty transcript.
        const { cwd, additionalDirectories, title, tierName, configOptions, source } = v
        return {
          ...emptyView(v.sessionId, {
            cwd,
            additionalDirectories,
            title,
            tierName,
            configOptions,
            source
          }),
          loading: true,
          applying: true,
          beforeReload: v.beforeReload ?? v
        }
      }
      if (e.phase === 'done')
        return {
          ...v,
          beforeReload: undefined,
          loading: false,
          applying: false,
          configOptions: [...e.configOptions]
        }
      const restored = v.beforeReload ?? v
      return {
        ...restored,
        loading: false,
        applying: false,
        ...(e.silent
          ? {}
          : {
              items: [
                ...restored.items,
                { type: 'notice', id: nextId(restored, 'notice'), text: `Error: ${e.message}` }
              ]
            })
      }
    }
  }
}
