import type {
  AcpSessionUpdate,
  AcpToolCall,
  PermissionView,
  RequestPermissionParams
} from '../shared/types'
import { mcpResult, type ResultBudget } from './mcp-result'
import { isMcpTool, rememberable } from './permissions'
import { maskText, MASK } from './mcp-mask'

const SECRET_KEY =
  /password|passwd|passphrase|token|secret|authorization|cookie|apikey|privatekey|credential|signature|sessionid|^key$|^auth$|^pwd$|^body$|^env$|^headers?$|^requestbody$/i

interface InputPreview {
  args: Record<string, unknown>
  redacted: boolean
  truncated: boolean
  conflict: boolean
}

/** Never mutate or use this lossy display copy to authorize an operation. */
export function mcpInputPreview(tc: AcpToolCall): InputPreview {
  const flags = { redacted: false, truncated: false, conflict: false }
  let remaining = 12000
  let entries = 200
  const clip = (text: string): string => {
    const size = Math.min(remaining, 2048)
    const visible = text.slice(0, size)
    remaining -= visible.length
    if (visible.length < text.length) flags.truncated = true
    const masked = maskText(visible)
    if (masked !== visible) flags.redacted = true
    return masked + (visible.length < text.length ? '…' : '')
  }
  function safe(value: unknown, key: string, depth: number): unknown {
    if (SECRET_KEY.test(key.replace(/[^a-z0-9]/gi, ''))) {
      flags.redacted = true
      return MASK
    }
    if (typeof value === 'string') return clip(value)
    if (!value || typeof value !== 'object') return value
    if (depth >= 6) {
      flags.truncated = true
      return '…'
    }
    const result: Record<string, unknown> = Object.create(null)
    for (const k in value) {
      if (!Object.hasOwn(value, k)) continue
      if (--entries < 0 || remaining <= 0) {
        flags.truncated = true
        break
      }
      result[clip(k)] = safe((value as Record<string, unknown>)[k], k, depth + 1)
    }
    return Array.isArray(value) ? Object.values(result) : result
  }
  const args: Record<string, unknown> = Object.create(null)
  for (const input of [tc.args, tc.rawInput]) {
    if (!input || typeof input !== 'object') continue
    for (const key in input) {
      if (!Object.hasOwn(input, key) || key === 'toolSummary') continue
      if (--entries < 0 || remaining <= 0) {
        flags.truncated = true
        break
      }
      const name = clip(key)
      const value = safe(input[key], key, 0)
      if (Object.hasOwn(args, name)) {
        if (JSON.stringify(args[name]) === JSON.stringify(value)) continue
        flags.conflict = true
        args[name] = { args: args[name], rawInput: value }
      } else args[name] = value
    }
  }
  return { args, ...flags }
}

export function permissionView(p: RequestPermissionParams, cwd: string | null): PermissionView {
  const tc = p.toolCall
  const canRemember = p.options.some((o) => o.kind === 'allow_once') && rememberable(tc, cwd)
  if (!isMcpTool(tc.name))
    return {
      sessionId: p.sessionId,
      options: p.options,
      toolCall: tc,
      canRemember,
      sensitivePath:
        !!tc.name?.trim() && !canRemember && p.options.some((o) => o.kind === 'allow_once')
    }
  const { args, ...preview } = mcpInputPreview(tc)
  return {
    sessionId: p.sessionId,
    canRemember,
    preview,
    options: p.options.map(({ kind, optionId }) => ({ kind, optionId, name: kind })),
    toolCall: {
      toolCallId: tc.toolCallId,
      name: tc.name,
      kind: tc.kind,
      title: tc.title && maskText(tc.title.slice(0, 256)),
      args
    }
  }
}

/** Apply the same input boundary to live and replayed tool events. */
export function mcpTimelineUpdate(
  tc: AcpToolCall,
  sessionUpdate: 'tool_call' | 'tool_call_update',
  budget?: ResultBudget
): AcpSessionUpdate {
  const { args } = mcpInputPreview(tc)
  const summary = tc.args?.toolSummary ?? tc.rawInput?.toolSummary
  return {
    sessionUpdate,
    toolCallId: tc.toolCallId,
    name: tc.name,
    kind: tc.kind,
    status: tc.status,
    title: tc.title && maskText(tc.title.slice(0, 256)),
    rawInput: args,
    ...(typeof summary === 'string' && { args: { toolSummary: maskText(summary.slice(0, 256)) } }),
    ...mcpResult(tc, budget)
  }
}
