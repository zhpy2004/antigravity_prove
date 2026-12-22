import { useEffect, useState } from 'react'
import {
  emptyActivitySnapshot,
  type ActivityItem,
  type ActivitySnapshot
} from '../../../shared/activity'
import type { AgyApi } from '../../../shared/ipc-contract'
import type { ToolItem } from '../../../shared/types'
import type { Translate } from '../i18n'
import { formatElapsed } from './useElapsed'

export function activitySubtitle(item: ActivityItem, t: Translate): string {
  if (item.kind === 'subagent') {
    const parts: string[] = []
    if (item.subagentType) parts.push(item.subagentType)
    else if (item.source === 'swarm') {
      parts.push(
        item.swarmMember
          ? `${t('activitySwarmSubtitle')} · ${item.swarmMember}`
          : t('activitySwarmSubtitle')
      )
    } else if (item.source === 'desktop') parts.push(t('activityDesktopSubtitle'))
    else parts.push(t('activitySubagentSubtitle'))
    if (item.stepCount !== undefined && item.stepCount > 0) {
      parts.push(
        item.stepCount === 1
          ? t('activitySubagentOneStep')
          : t('activitySubagentSteps', { count: item.stepCount })
      )
    }
    return parts.join(' · ')
  }
  if (item.source === 'server') return item.subtitle ?? t('activityServerSubtitle')
  if (item.source === 'desktop') return t('activityDesktopSubtitle')
  return t('activityTaskSubtitle')
}

export function activityCompletedSummary(item: ActivityItem, t: Translate): string {
  const parts: string[] = []
  if (item.kind === 'subagent') {
    if (item.subagentType) parts.push(item.subagentType)
    else if (item.source === 'swarm') {
      parts.push(
        item.swarmMember
          ? `${t('activitySwarmSubtitle')} · ${item.swarmMember}`
          : t('activitySwarmSubtitle')
      )
    }
    if (item.status === 'failed') parts.push(t('activityStatusFailed'))
    else if (item.status === 'idle') parts.push(t('activityStatusIdle'))
    else parts.push(t('activityStatusCompleted'))
    if (item.stepCount !== undefined && item.stepCount > 0) {
      parts.push(
        item.stepCount === 1
          ? t('activitySubagentOneStep')
          : t('activitySubagentSteps', { count: item.stepCount })
      )
    }
  } else {
    if (item.exitCode !== undefined) parts.push(t('activityExit', { code: item.exitCode }))
    else if (item.status === 'failed') parts.push(t('activityStatusFailed'))
    else parts.push(t('activityStatusCompleted'))
  }
  if (item.durationMs !== undefined) {
    parts.push(formatElapsed(Math.floor(item.durationMs / 1000), t))
  }
  return parts.join(' · ')
}

const normalizeCmd = (cmd: string): string => cmd.trim().replace(/\s+/g, ' ').toLowerCase()

function rawString(raw: unknown, keys: string[]): string | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const obj = raw as Record<string, unknown>
  for (const key of keys) {
    const val = obj[key]
    if (typeof val === 'string' && val.trim()) return val.trim()
  }
  return undefined
}

/**
 * Resolve a live or completed Turn Trail tool step to a matching Activity item id.
 * Returns undefined when no exact match exists so callers can fall back to the overview.
 */
export function resolveActivityItemId(
  snapshot: ActivitySnapshot,
  tool: ToolItem
): string | undefined {
  const all = [...snapshot.running, ...snapshot.completed]
  const exact = all.find((it) => it.id === `acp:${tool.id}` || it.toolCallId === tool.id)
  if (exact) return exact.id

  if (tool.name === 'invoke_subagent') {
    const subs = all.filter((it) => it.kind === 'subagent')
    const role = rawString(tool.rawInput, ['Role', 'role'])?.toLowerCase()
    if (role) {
      const byRole = subs.find(
        (it) => it.role?.trim().toLowerCase() === role || it.title.trim().toLowerCase() === role
      )
      if (byRole) return byRole.id
    }
    const normTitle = normalizeCmd(tool.title)
    if (normTitle) {
      const exactTitle = subs.find((it) => normalizeCmd(it.role ?? it.title) === normTitle)
      if (exactTitle) return exactTitle.id
      const partial = subs.filter((it) => {
        const name = normalizeCmd(it.role ?? it.title)
        return name.length > 0 && normTitle.includes(name)
      })
      if (partial.length === 1) return partial[0].id
    }
    return subs.length === 1 ? subs[0].id : undefined
  }

  if (tool.kind === 'execute' || tool.name === 'run_command') {
    const tasks = all.filter((it) => it.kind === 'task')
    const cmd = rawString(tool.rawInput, ['CommandLine', 'commandLine', 'command', 'cmd'])
    if (cmd) {
      const norm = normalizeCmd(cmd)
      const byCmd = tasks.find((it) => it.command && normalizeCmd(it.command) === norm)
      if (byCmd) return byCmd.id
    }
    const titles = [tool.summary, tool.title]
      .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      .map((s) => s.trim().toLowerCase())
    if (titles.length) {
      const byTitle = tasks.find((it) => titles.includes(it.title.trim().toLowerCase()))
      if (byTitle) return byTitle.id
    }
  }
  return undefined
}

export function useActivitySnapshot(
  api: AgyApi,
  sessionId: string,
  refreshKey?: unknown
): ActivitySnapshot {
  const [snapshot, setSnapshot] = useState<ActivitySnapshot>(() => emptyActivitySnapshot(sessionId))
  useEffect(() => {
    let live = true
    if (!sessionId) {
      queueMicrotask(() => {
        if (live) setSnapshot((prev) => (prev.sessionId === '' ? prev : emptyActivitySnapshot('')))
      })
      return () => {
        live = false
      }
    }
    let seq = 0
    const load = (): void => {
      const current = ++seq
      void api.activityList(sessionId).then(
        (next) => {
          if (live && current === seq) setSnapshot(next)
        },
        () => {}
      )
    }
    load()
    const off = api.onHost((e) => {
      if (e.type === 'activity' && e.sessionId === sessionId) load()
    })
    return () => {
      live = false
      off()
    }
  }, [api, sessionId, refreshKey])
  return snapshot.sessionId === sessionId ? snapshot : emptyActivitySnapshot(sessionId)
}
