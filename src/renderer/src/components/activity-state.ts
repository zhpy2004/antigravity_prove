import { useEffect, useState } from 'react'
import {
  emptyActivitySnapshot,
  type ActivityItem,
  type ActivitySnapshot
} from '../../../shared/activity'
import type { AgyApi } from '../../../shared/ipc-contract'
import type { Translate } from '../i18n'

export function activitySubtitle(item: ActivityItem, t: Translate): string {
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
