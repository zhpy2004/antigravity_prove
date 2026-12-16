import { desktopToolHint } from '../../../shared/desktop-tools'
import type { ToolItem, TranscriptItem } from '../../../shared/types'

export function toolFailed(item: ToolItem): boolean {
  return item.status === 'failed' || (item.exitCode !== undefined && item.exitCode !== 0)
}

/** The call and its permission can arrive in either order, with different detail. */
function visibleItems(items: TranscriptItem[]): TranscriptItem[] {
  const desktop = new Map<string, boolean>()
  for (const item of items) {
    if (item.type !== 'tool' && item.type !== 'permission') continue
    const call = item.type === 'tool' ? item : item.params.toolCall
    const id = 'toolCallId' in call ? call.toolCallId : call.id
    if (!id) continue
    const hint = desktopToolHint(call)
    const saved = item.type === 'tool' ? item.desktopTool : undefined
    if (saved === false || hint === false) desktop.set(id, false)
    else if ((saved || hint) && !desktop.has(id)) desktop.set(id, true)
  }
  return items.filter((item) => {
    if (item.type === 'tool') return !desktop.get(item.id) || toolFailed(item)
    if (item.type === 'permission' && item.resolution === 'auto') {
      return !desktop.get(item.params.toolCall.toolCallId)
    }
    return true
  })
}

export type TurnRow =
  | { kind: 'item'; item: TranscriptItem; finalDiffs?: ToolItem['diffs'] }
  | { kind: 'activity'; steps: TranscriptItem[]; live: boolean; durationMs?: number }
  | { kind: 'changes'; id: string; diffs: ToolItem['diffs'] }

/**
 * Work only with the display order. Leave the original transcript intact for navigation,
 * session exports, context estimates and plugins. Cards and failures split a run in place.
 */
export function turnRows(
  transcript: TranscriptItem[],
  running: boolean,
  hasCard: (tool: ToolItem) => boolean
): TurnRow[] {
  const items = visibleItems(transcript)
  const rows: TurnRow[] = []
  let start = 0
  while (start < items.length) {
    const first = items[start]
    const prompt = first.type === 'user' ? first : undefined
    if (prompt) rows.push({ kind: 'item', item: prompt })
    const from = prompt ? start + 1 : start
    let end = from
    let lastReply = -1
    let lastTool = -1
    while (end < items.length && items[end].type !== 'user') {
      const entry = items[end]
      if (entry.type === 'tool') lastTool = end
      if (entry.type === 'agent' && entry.text.trim()) lastReply = end
      end++
    }
    const live = running && end === items.length
    const diffs: ToolItem['diffs'] = []
    let group: Extract<TurnRow, { kind: 'activity' }> | undefined
    let lastGroup: typeof group
    let worked = false
    for (let i = from; i < end; i++) {
      const item = items[i]
      let fold = false
      if (item.type === 'tool') {
        const ok = !toolFailed(item)
        if (ok && item.status === 'completed') {
          fold = !hasCard(item)
          if (!live) diffs.push(...item.diffs)
        }
        worked = true
      } else if (item.type === 'thought') {
        if (!item.text.trim()) continue
        fold = true
      } else if (item.type === 'permission') {
        fold = item.resolution === 'auto'
      } else if (item.type === 'agent') {
        // Keep the introduction, latest answer and interactive PR cards on the surface.
        fold =
          worked && (i < lastReply || (live && i < lastTool)) && !item.text.includes('<pr-created>')
      }
      if (fold) {
        if (!group) {
          group = { kind: 'activity', steps: [], live }
          lastGroup = group
          rows.push(group)
        }
        group.steps.push(item)
      } else {
        group = undefined
        rows.push({ kind: 'item', item })
      }
    }
    // A turn with an approval or failure may have several groups. Show its time only once.
    if (lastGroup && !live) lastGroup.durationMs = prompt?.durationMs
    const tail = rows.at(-1)
    if (
      !live &&
      tail?.kind === 'item' &&
      tail.item.type === 'agent' &&
      tail.item === items[lastReply]
    ) {
      tail.finalDiffs = diffs
    } else if (diffs.length) rows.push({ kind: 'changes', id: first.id, diffs })
    start = end
  }
  return rows
}

export type ActivityStep = TranscriptItem | ToolItem[]

/** Group only adjacent calls of the same kind. Never reorder commentary or other tools. */
export function activitySteps(steps: TranscriptItem[]): ActivityStep[] {
  const result: ActivityStep[] = []
  for (const step of steps) {
    if (step.type === 'tool' && ['read', 'edit', 'execute', 'search'].includes(step.kind)) {
      const previous = result.at(-1)
      if (Array.isArray(previous) && previous[0].kind === step.kind) previous.push(step)
      else result.push([step])
    } else result.push(step)
  }
  return result
}
