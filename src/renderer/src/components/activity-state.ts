import { useEffect, useState } from 'react'
import {
  emptyActivitySnapshot,
  type ActivityItem,
  type ActivitySnapshot
} from '../../../shared/activity'
import type { AgyApi } from '../../../shared/ipc-contract'
import type { Translate } from '../i18n'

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

export function useActivitySnapshot(
  api: AgyApi,
  sessionId: string,
  refreshKey?: unknown
): ActivitySnapshot {
  const [snapshot, setSnapshot] = useState<ActivitySnapshot>(() => emptyActivitySnapshot(sessionId))
  useEffect(() => {
    if (!sessionId) return
    let live = true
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
