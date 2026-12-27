// Pure coalescer for high-frequency ManagerEvent streams.
// Never mutates its input; preserves exact per-session ordering and reducer semantics.
import type { AcpSessionUpdate, AcpToolCall, ManagerEvent } from './types'

export interface StampedManagerEvent {
  e: ManagerEvent
  now?: number
}

const IMMEDIATE_HOST_KINDS = new Set([
  'turn_start',
  'turn_end',
  'turn_error',
  'agent_exit',
  'permission',
  'permission_resolved',
  'ask',
  'ask_resolved',
  'ask_deferred',
  'reload',
  'fork_history',
  'wakeup'
])

/** Events that must flush any pending frame batch immediately so state transitions never lag. */
export function isImmediateManagerEvent(e: ManagerEvent): boolean {
  return e.type === 'queue' || (e.type === 'host' && IMMEDIATE_HOST_KINDS.has(e.event.kind))
}

type TextUpdateKind = 'agent_message_chunk' | 'agent_thought_chunk' | 'user_message_chunk'

function isTextChunk(
  u: AcpSessionUpdate
): u is { sessionUpdate: TextUpdateKind; content: { type: 'text'; text: string } } {
  return (
    (u.sessionUpdate === 'agent_message_chunk' ||
      u.sessionUpdate === 'agent_thought_chunk' ||
      u.sessionUpdate === 'user_message_chunk') &&
    typeof (u as { content?: { text?: unknown } }).content?.text === 'string'
  )
}

function isToolUpdate(
  u: AcpSessionUpdate
): u is { sessionUpdate: 'tool_call' | 'tool_call_update' } & AcpToolCall {
  return (
    (u.sessionUpdate === 'tool_call' || u.sessionUpdate === 'tool_call_update') &&
    typeof (u as { toolCallId?: unknown }).toolCallId === 'string'
  )
}

function mergeContent(
  prev: AcpToolCall['content'],
  next: AcpToolCall['content']
): AcpToolCall['content'] {
  if (!next?.length) return prev
  if (!prev?.length) return next
  const nextHasDiff = next.some((c) => c.type === 'diff')
  const nextBlocks = next.map((c) => (c.type === 'content' ? c.content : c))
  const nextHasImage = nextBlocks.some((b) => b?.type === 'image')
  const nextHasText = nextBlocks.some((b) => b?.type === 'text' && b.text)
  const kept = prev.filter((c) => {
    if (c.type === 'diff') return !nextHasDiff
    const block = c.type === 'content' ? c.content : c
    if (block?.type === 'image') return !nextHasImage
    if (block?.type === 'text') return !nextHasText
    return true
  })
  return kept.length ? [...kept, ...next] : next
}

function mergeToolUpdate(
  prev: { sessionUpdate: 'tool_call' | 'tool_call_update' } & AcpToolCall,
  next: { sessionUpdate: 'tool_call' | 'tool_call_update' } & AcpToolCall
): { sessionUpdate: 'tool_call' | 'tool_call_update' } & AcpToolCall {
  const name = next.name ?? prev.name ?? (prev.title || undefined)
  const rawInput =
    next.rawInput && Object.keys(next.rawInput).length ? next.rawInput : prev.rawInput
  const args = prev.args || next.args ? { ...prev.args, ...next.args } : undefined
  const locations =
    prev.locations?.length && next.locations?.length
      ? [...prev.locations, ...next.locations]
      : (next.locations ?? prev.locations)
  const content = mergeContent(prev.content, next.content)
  const nextHasText = Boolean(
    next.content?.some((c) => {
      const block = c.type === 'content' ? c.content : c
      return block?.type === 'text' && block.text
    })
  )
  const prevRaw =
    prev.rawOutput && nextHasText && typeof next.rawOutput?.output !== 'string'
      ? Object.fromEntries(Object.entries(prev.rawOutput).filter(([k]) => k !== 'output'))
      : prev.rawOutput
  const mergedRaw =
    prevRaw || next.rawOutput
      ? {
          ...prevRaw,
          ...(typeof next.rawOutput?.output === 'string' ? { output: next.rawOutput.output } : {}),
          ...(typeof next.rawOutput?.exit_code === 'number'
            ? { exit_code: next.rawOutput.exit_code }
            : {})
        }
      : undefined
  const rawOutput = mergedRaw && Object.keys(mergedRaw).length > 0 ? mergedRaw : undefined
  return {
    sessionUpdate: prev.sessionUpdate,
    toolCallId: prev.toolCallId,
    ...(name !== undefined ? { name } : {}),
    ...((next.title ?? prev.title) !== undefined ? { title: next.title ?? prev.title } : {}),
    ...((next.kind ?? prev.kind) !== undefined ? { kind: next.kind ?? prev.kind } : {}),
    ...((next.status ?? prev.status) !== undefined ? { status: next.status ?? prev.status } : {}),
    ...(args ? { args } : {}),
    ...(rawInput ? { rawInput } : {}),
    ...(rawOutput ? { rawOutput } : {}),
    ...(locations ? { locations } : {}),
    ...(content ? { content } : {}),
    ...(prev.outputTruncated || next.outputTruncated ? { outputTruncated: true } : {}),
    ...(prev.imagesOmitted || next.imagesOmitted ? { imagesOmitted: true } : {})
  }
}

const REPLACEABLE_UPDATES = new Set([
  'usage_update',
  'available_commands_update',
  'config_option_update',
  'current_mode_update',
  'session_info_update'
])

/**
 * Coalesce a batch of stamped ManagerEvents while keeping exact per-session transcript ordering:
 * - Adjacent text/thought/user chunks of the same kind concatenate per session.
 * - Rapid updates to the same toolCallId merge without dropping diffs, images, output or locations.
 * - Repeated queue and replaceable metadata updates keep only the latest value.
 * - Host events act as per-session ordering barriers.
 */
export function coalesceManagerEvents(
  events: readonly StampedManagerEvent[]
): StampedManagerEvent[] {
  if (events.length <= 1) return events.slice()
  const out: (StampedManagerEvent | null)[] = []
  const lastText = new Map<string, { kind: TextUpdateKind; index: number }>()
  const lastTool = new Map<string, Map<string, number>>()
  const lastQueue = new Map<string, number>()
  const lastReplaceable = new Map<string, Map<string, number>>()

  for (const item of events) {
    const { e } = item
    const sid = e.sessionId
    if (e.type === 'queue') {
      const prevIdx = lastQueue.get(sid)
      if (prevIdx !== undefined) out[prevIdx] = null
      lastQueue.set(sid, out.length)
      out.push(item)
      continue
    }
    if (e.type === 'host') {
      lastText.delete(sid)
      lastTool.delete(sid)
      lastReplaceable.delete(sid)
      out.push(item)
      continue
    }
    const u = e.update
    if (isTextChunk(u)) {
      const prev = lastText.get(sid)
      if (prev && prev.kind === u.sessionUpdate) {
        const slot = out[prev.index]
        if (
          slot &&
          slot.e.type === 'update' &&
          isTextChunk(slot.e.update) &&
          !!slot.e.wakeup === !!e.wakeup
        ) {
          out[prev.index] = {
            e: {
              sessionId: sid,
              type: 'update',
              ...(e.wakeup ? { wakeup: true } : {}),
              update: {
                sessionUpdate: u.sessionUpdate,
                content: { type: 'text', text: slot.e.update.content.text + u.content.text }
              }
            },
            now: slot.now ?? item.now
          }
          continue
        }
      }
      lastText.set(sid, { kind: u.sessionUpdate, index: out.length })
      out.push(item)
      continue
    }
    if (isToolUpdate(u)) {
      lastText.delete(sid)
      let tools = lastTool.get(sid)
      if (!tools) {
        tools = new Map()
        lastTool.set(sid, tools)
      }
      const prevIdx = tools.get(u.toolCallId)
      if (prevIdx !== undefined) {
        const slot = out[prevIdx]
        if (slot && slot.e.type === 'update' && isToolUpdate(slot.e.update)) {
          const wakeup = slot.e.wakeup || e.wakeup
          out[prevIdx] = {
            e: {
              sessionId: sid,
              type: 'update',
              ...(wakeup ? { wakeup: true } : {}),
              update: mergeToolUpdate(slot.e.update, u)
            },
            now: slot.now ?? item.now
          }
          continue
        }
      }
      tools.set(u.toolCallId, out.length)
      out.push(item)
      continue
    }
    if (REPLACEABLE_UPDATES.has(u.sessionUpdate)) {
      let rep = lastReplaceable.get(sid)
      if (!rep) {
        rep = new Map()
        lastReplaceable.set(sid, rep)
      }
      if (u.sessionUpdate === 'session_info_update' && typeof u.title !== 'string') {
        out.push(item)
        continue
      }
      if (u.sessionUpdate === 'config_option_update') {
        const prevMode = rep.get('current_mode_update')
        if (prevMode !== undefined) {
          out[prevMode] = null
          rep.delete('current_mode_update')
        }
      }
      const prevIdx = rep.get(u.sessionUpdate)
      if (prevIdx !== undefined) out[prevIdx] = null
      rep.set(u.sessionUpdate, out.length)
      out.push(item)
      continue
    }
    out.push(item)
  }

  return out.filter((x): x is StampedManagerEvent => x !== null)
}
