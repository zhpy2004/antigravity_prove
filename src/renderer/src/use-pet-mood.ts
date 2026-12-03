import { useEffect, useRef, useState } from 'react'
import type { AgyCliResult } from '../../shared/agy-cli-data'
import type { SessionView } from '../../shared/types'
import { PET_DONE_MS, hasPending, lastTurnOutcome, petMood, type PetMood } from './pet'
import { ringStatus } from './components/QuotaHint'

/**
 * The pet's mood for a session. "done" lasts PET_DONE_MS after a turn ends: the end is noticed
 * when `view.running` turns false, and a timer brings the pet back to idle afterwards.
 */
export function usePetMood(
  view: SessionView,
  usage: AgyCliResult | undefined,
  modelName: string | undefined
): PetMood {
  const [clock, setClock] = useState<{ endedAt: number | null; now: number }>({
    endedAt: null,
    now: 0
  })
  const wasRunning = useRef(view.running)
  useEffect(() => {
    const ended = wasRunning.current && !view.running
    wasRunning.current = view.running
    if (!ended) return
    const at = Date.now()
    setClock({ endedAt: at, now: at })
    const timer = setTimeout(() => setClock({ endedAt: at, now: Date.now() }), PET_DONE_MS + 50)
    return () => clearTimeout(timer)
  }, [view.running])
  const ring = ringStatus(usage, modelName)
  return petMood({
    running: view.running,
    pending: hasPending(view.items),
    outcome: lastTurnOutcome(view.items),
    quotaEmpty: ring !== null && ring.used >= 1,
    endedAt: clock.endedAt,
    now: clock.now
  })
}
