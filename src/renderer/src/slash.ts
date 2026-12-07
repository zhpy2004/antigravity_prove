import { useEffect, useState } from 'react'
import type { AgyApi } from '../../shared/ipc-contract'
import type { SkillEntry } from '../../shared/extensions'
import { skillDraft, skillSummary } from './settings/skill-catalog'

export interface SlashCommand {
  name: string
  description: string
  draft?: string
}

/**
 * Slash-command menu state for a text box: open while the text is "/" plus a word (no space
 * yet), filtered by that word, names starting with it first. Esc dismisses it for the current
 * text only.
 */
export function useSlash(
  text: string,
  commands: SlashCommand[]
): {
  open: boolean
  items: SlashCommand[]
  index: number
  move(delta: number): void
  close(): void
} {
  const [sel, setSel] = useState({ q: '', i: 0 })
  const [dismissed, setDismissed] = useState<string | null>(null)
  const m = /^\/(\S*)$/.exec(text)
  const q = m ? m[1].toLowerCase() : null
  const items =
    q === null || text === dismissed
      ? []
      : commands
          .filter((c) => c.name.toLowerCase().includes(q))
          .sort(
            (a, b) =>
              Number(!a.name.toLowerCase().startsWith(q)) -
              Number(!b.name.toLowerCase().startsWith(q))
          )
  const index = sel.q === q ? Math.min(sel.i, Math.max(0, items.length - 1)) : 0
  return {
    open: items.length > 0,
    items,
    index,
    move: (delta) =>
      setSel({ q: q ?? '', i: (index + delta + items.length) % Math.max(1, items.length) }),
    close: () => setDismissed(text)
  }
}

/** Never shadow an ACP command or guess between duplicate skill names. */
export function withBuiltinCommands(
  commands: SlashCommand[],
  skills: SkillEntry[],
  zh: boolean
): SlashCommand[] {
  const taken = new Set(commands.map((c) => c.name))
  const seen = new Set<string>()
  for (const skill of skills) {
    if (!skill.enabled || skill.issue) continue
    if (seen.has(skill.name)) taken.add(skill.name)
    seen.add(skill.name)
  }
  const extra = skills.filter(
    (s) =>
      s.scope === 'builtin' &&
      s.enabled &&
      !s.issue &&
      s.slashInvocable !== false &&
      !taken.has(s.name)
  )
  return [
    ...commands,
    ...extra.map((s) => ({
      name: s.name,
      description: zh ? skillSummary({ ...s, builtin: true }) : s.description,
      draft: skillDraft(s, false, zh)
    }))
  ]
}
export function useDesktopCommands(
  api: AgyApi,
  id: string,
  text: string,
  commands: SlashCommand[],
  zh: boolean
): SlashCommand[] {
  const [catalog, set] = useState<{ id: string; rows: SkillEntry[] }>()
  const active = text.startsWith('/')
  useEffect(() => {
    if (!active) return
    let live = true
    void api.extension({ kind: 'catalog', sessionId: id }).then(
      (r) => {
        if (live) set({ id, rows: r.skills ?? [] })
      },
      () => {
        if (live) set(undefined)
      }
    )
    return () => {
      live = false
    }
  }, [api, id, active])
  return active && catalog?.id === id ? withBuiltinCommands(commands, catalog.rows, zh) : commands
}
export function expandSkillCommand(text: string, commands: SlashCommand[]): string {
  const match = /^\/(\S+)(?:\s+|$)/.exec(text)
  const expansion = match && commands.find((c) => c.name === match[1])?.draft
  return match && expansion ? expansion + text.slice(match[0].length) : text
}
