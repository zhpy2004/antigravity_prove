import type { AcpToolCall, PermissionOutcome, RequestPermissionParams } from '../shared/types'

/** Host-owned UI tools: approved silently (agy asks for them even in auto mode, Phase 1). */
export const AUTO_ALLOW_TOOLS: ReadonlySet<string> = new Set([
  'mcp_agyhost_update_plan',
  'mcp_agyhost_wrap_up',
  'mcp_agyhost_ask_choices'
])

/** agy's name for a tool of the agyhost server: plugin tools come through as `mcp_agyhost_<pluginId>_<tool>`. */
const AGYHOST_TOOL_PREFIX = 'mcp_agyhost_'

/**
 * Plugin tools run plugin code in the main process, so only names a running plugin actually
 * registered are approved silently. The prefix alone is not enough: a user's own MCP server
 * named `agyhost_*` would produce the same prefix.
 */
function isRegisteredPluginTool(name: string, isPluginTool: (tool: string) => boolean): boolean {
  return (
    name.startsWith(AGYHOST_TOOL_PREFIX) && isPluginTool(name.slice(AGYHOST_TOOL_PREFIX.length))
  )
}

/** Session-allowlist key: execute tools are scoped to the command's first word. */
export function permissionKey(tc: AcpToolCall): string {
  const name = tc.name ?? tc.title ?? 'tool'
  if (tc.kind !== 'execute') return name
  const cmd = (tc.args?.CommandLine ?? tc.rawInput?.CommandLine) as unknown
  const first = typeof cmd === 'string' ? (cmd.trim().split(/\s+/)[0] ?? '').toLowerCase() : ''
  return `${name}:${first}`
}

export type PermissionDecision = { action: 'auto'; outcome: PermissionOutcome } | { action: 'ask' }

export function routePermission(
  p: RequestPermissionParams,
  sessionAllow: ReadonlySet<string>,
  /** Full-access mode: allow everything that offers an allow option. */
  fullAccess = false,
  /** Is this (prefix-less) name a tool of a running plugin? Usually FeatureService.hasTool. */
  isPluginTool: (tool: string) => boolean = () => false
): PermissionDecision {
  const allow = p.options.find((o) => o.kind === 'allow_once')
  if (!allow) return { action: 'ask' }
  const name = p.toolCall.name ?? ''
  if (
    fullAccess ||
    AUTO_ALLOW_TOOLS.has(name) ||
    isRegisteredPluginTool(name, isPluginTool) ||
    sessionAllow.has(permissionKey(p.toolCall))
  ) {
    return {
      action: 'auto',
      outcome: { outcome: { outcome: 'selected', optionId: allow.optionId } }
    }
  }
  return { action: 'ask' }
}

export function outcomeFor(
  p: RequestPermissionParams,
  choice: 'allow' | 'deny' | 'cancelled'
): PermissionOutcome {
  if (choice === 'cancelled') return { outcome: { outcome: 'cancelled' } }
  const kind = choice === 'allow' ? 'allow_once' : 'reject_once'
  const opt = p.options.find((o) => o.kind === kind)
  // No matching option: fall back to cancelled, which agy treats as "not allowed".
  return opt
    ? { outcome: { outcome: 'selected', optionId: opt.optionId } }
    : { outcome: { outcome: 'cancelled' } }
}
