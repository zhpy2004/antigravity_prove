import { useCallback, useEffect, useRef, useState } from 'react'
import type { AgyApi } from '../../../shared/ipc-contract'
import type { SessionFeatureInfo } from '../../../shared/plugin-api'

/**
 * The plugins' per-session switches (`api.sessionFeatures`) for a session, or the defaults for
 * a session not created yet (`null`). Read again when the session changes, when the plugin list
 * changes (a plugin switched on or off), and on `refresh()`.
 */
export function useSessionFeatures(
  api: AgyApi,
  sessionId: string | null
): { features: SessionFeatureInfo[]; refresh(): void } {
  const [features, setFeatures] = useState<SessionFeatureInfo[]>([])
  const seq = useRef(0)
  const refresh = useCallback((): void => {
    const mine = ++seq.current
    api.sessionFeatures(sessionId).then(
      (list) => {
        if (mine === seq.current) setFeatures(Array.isArray(list) ? list : [])
      },
      (e: unknown) => console.error('[plugins] could not read session features', e)
    )
  }, [api, sessionId])
  useEffect(() => {
    refresh()
    const off = api.onHost((e) => {
      if (e.type === 'plugins') refresh()
    })
    // A later refresh (another session) bumps `seq`, so an older answer is dropped.
    return off
  }, [api, refresh])
  return { features, refresh }
}
