// Presentation only. A tool name or title must never grant any permissions.
// These three calls already have a dedicated plan, question or recap in the UI.
const desktopTools = new Set(['update_plan', 'ask_choices', 'wrap_up'])
const prefix = 'mcp_agyhost_'
const titlePattern = /^MCP Tool\s+(\w+)$/i

/** A partial ACP event may have no tool identity yet. Explicit third-party data wins. */
export function desktopToolHint(call: {
  name?: string
  title?: string
  summary?: string
  args?: Record<string, unknown>
  rawInput?: unknown
}): boolean | undefined {
  const name = call.name?.trim() ?? ''
  if (name.startsWith(prefix)) return desktopTools.has(name.slice(prefix.length))
  if (name && name !== 'tool' && name !== 'call_mcp_tool' && !titlePattern.test(name)) {
    return false
  }

  // Newer agy uses call_mcp_tool with ServerName/ToolName or server_name/tool_name.
  let host = false
  let known = false
  let summary: string | undefined
  for (const input of [call.args, call.rawInput]) {
    if (!input || typeof input !== 'object') continue
    for (const [key, value] of Object.entries(input)) {
      if (typeof value !== 'string' || !value.trim()) continue
      const field = key.replaceAll('_', '').toLowerCase()
      if (/^(mcp)?server(name|id)?$/.test(field)) {
        if (value.trim() !== 'agyhost') return false
        host = true
      } else if (field === 'toolsummary') summary = value
      else if (/^(mcp)?tool(name)?$/.test(field)) {
        if (!desktopTools.has(value.trim())) return false
        known = true
      }
    }
  }
  if (host && known) return true
  for (const label of [call.title, call.summary, summary, name]) {
    const match = label && titlePattern.exec(label.trim())
    if (match) return desktopTools.has(match[1])
  }
  return undefined
}
