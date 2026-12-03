import type { PetCoat } from '../../shared/app-settings'
import type { TranscriptItem } from '../../shared/types'

export type { PetCoat }
export { PET_COATS } from '../../shared/app-settings'

export type PetMood = 'idle' | 'work' | 'wait' | 'error' | 'done'
/** How long the "done" pose lasts after a turn ends normally. */
export const PET_DONE_MS = 4000

/** How the last turn ended: from the notices after the newest user message. */
export function lastTurnOutcome(items: TranscriptItem[]): 'ok' | 'error' | 'interrupted' | null {
  let lastUser = -1
  for (let i = items.length - 1; i >= 0; i--) {
    if (items[i].type === 'user') {
      lastUser = i
      break
    }
  }
  if (lastUser < 0) return null
  for (const it of items.slice(lastUser + 1)) {
    if (it.type !== 'notice') continue
    if (it.text.startsWith('Error:')) return 'error'
    if (it.text === 'Interrupted') return 'interrupted'
  }
  return 'ok'
}

/** An approval or a question is waiting for the user (a deferred question counts). */
export function hasPending(items: TranscriptItem[]): boolean {
  return items.some(
    (it) => (it.type === 'permission' && !it.resolution) || (it.type === 'ask' && !it.answers)
  )
}

export function petMood(i: {
  running: boolean
  pending: boolean
  outcome: ReturnType<typeof lastTurnOutcome>
  quotaEmpty: boolean
  endedAt: number | null
  now: number
}): PetMood {
  if (i.pending) return 'wait'
  if (i.running) return 'work'
  if (i.outcome === 'error' || i.quotaEmpty) return 'error'
  if (i.outcome === 'ok' && i.endedAt !== null && i.now - i.endedAt < PET_DONE_MS) return 'done'
  return 'idle'
}

/**
 * A sitting kitten, 12 columns x 10 rows of 4px cells (48 x 40).
 * a fur, d dark fur (tail), s forehead stripe, l paws, e eyes, w eye shine, c blush / inner ear,
 * p nose, b sweat drop, '.' empty. Tail cells are the d's from column 8 on (they sway).
 */
const BASE = [
  '.a.....a....',
  '.ac...ca....',
  '.aaasasaa...',
  'aaaaaaaaa...',
  'aweaaawea...',
  'acaapaaca.d.',
  '.aaaaaaa..d.',
  '.aaaaaaa.d..',
  '.aaaaaaad...',
  '.llaaall....'
]
const edit = (patch: Record<number, string>): string[] => BASE.map((r, i) => patch[i] ?? r)

export const PET_FRAMES: Record<PetMood, string[]> = {
  idle: BASE,
  // narrowed, focused eyes
  work: edit({ 4: 'aeeaaaeea...' }),
  // big round eyes with a shine (the head tilt is CSS)
  wait: edit({ 3: 'aeeaaaeea...', 4: 'aweaaawea...' }),
  // > < eyes, sweat drop, flat mouth
  error: edit({
    1: '.ac...ca..b.',
    2: '.aaasasaa.b.',
    3: 'aeaaaaaea...',
    4: 'aaeaaaeaa...',
    5: 'aeaapaaea.d.',
    6: '.aaeeeaa..d.'
  }),
  // closed happy eyes, a small mouth, tail straight up
  done: edit({
    1: '.ac...ca..d.',
    2: '.aaasasaa.d.',
    3: 'aeeaaaeea.d.',
    4: 'aaaaaaaaa.d.',
    5: 'acaapaaca.d.',
    6: '.aaeaeaa..d.',
    7: '.aaaaaaa.d..'
  })
}

export const PET_SYMBOLS = 'adslewcpb'

export interface PetPixel {
  x: number
  y: number
  ch: string
  tail: boolean
}

/** The filled cells of a frame, in pixel units of 4. */
export function petPixels(mood: PetMood): PetPixel[] {
  const out: PetPixel[] = []
  PET_FRAMES[mood].forEach((row, y) =>
    [...row].forEach((ch, x) => {
      if (ch !== '.') out.push({ x, y, ch, tail: ch === 'd' && x >= 8 })
    })
  )
  return out
}
