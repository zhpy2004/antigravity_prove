import type { Look } from '../../shared/app-settings'
import { drawnMode, type ThemeMode } from './themes'

interface Shown {
  look: string | undefined
  mode: ThemeMode
}
type Wanted = { look: Look; mode?: ThemeMode }

const shown = (): Shown => ({ look: document.documentElement.dataset.look, mode: drawnMode() })
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const same = (a: Wanted, b: Shown): boolean => a.look === b.look && a.mode === b.mode

/** Between Starry night and Dawn the whole screen brightens or darkens; anything else fades. */
export function switchKind(from: Shown, to: Shown): 'day' | 'night' | 'fade' {
  if (from.look !== 'sky' || to.look !== 'sky' || from.mode === to.mode) return 'fade'
  return to.mode === 'light' ? 'day' : 'night'
}

/**
 * Light/dark reaches the page through the main process, so it lands a moment after the setting
 * is saved. The old picture stays up until both halves of the theme are in place.
 */
async function arrived(want: Wanted, before: Shown): Promise<void> {
  const until = Date.now() + (want.mode ? 600 : 150)
  while (Date.now() < until) {
    const now = shown()
    if (now.look === want.look && (want.mode ? now.mode === want.mode : now.mode !== before.mode))
      return
    await pause(10)
  }
}

/** The day/night change being played, kept so that choosing the first theme again turns it back. */
interface Passage {
  from: Shown
  to: Shown
  back: boolean
  /** Saves the first theme: held until the way back is nearly over, as saving redraws the page. */
  settle?: () => void
  timer?: ReturnType<typeof setTimeout>
}
let playing: Passage | undefined
let latest = 0

/** How long before the end of the way back to save; the theme needs a moment to arrive. */
const SAVE_AHEAD_MS = 120

function turnAround(passage: Passage, back: boolean, save: () => Promise<void>): Promise<void> {
  if (passage.back === back) return Promise.resolve()
  const animations = document.getAnimations().filter((a) => /^theme-/.test(nameOf(a)))
  animations.forEach((a) => a.reverse())
  passage.back = back
  clearTimeout(passage.timer)
  passage.settle = undefined
  if (!back) return Promise.resolve()
  return new Promise((resolve, reject) => {
    passage.settle = () => {
      clearTimeout(passage.timer)
      passage.settle = undefined
      save().then(resolve, reject)
    }
    const left = Number(animations[0]?.currentTime ?? 0)
    passage.timer = setTimeout(passage.settle, Math.max(0, left - SAVE_AHEAD_MS))
  })
}
const nameOf = (a: Animation): string => (a as CSSAnimation).animationName ?? ''

/** Saves a theme choice and plays the change. `mode` is left out when the system decides it. */
export async function switchTheme(want: Wanted, save: () => Promise<void>): Promise<void> {
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  if (still || document.hidden || !document.startViewTransition) return save()
  if (playing && same(want, playing.from)) return turnAround(playing, true, save)
  if (playing && same(want, playing.to)) return turnAround(playing, false, save)
  if (playing) clearTimeout(playing.timer)
  playing = undefined

  const turn = ++latest
  const root = document.documentElement
  const before = shown()
  let saved: Promise<void> | undefined
  let passage: Passage | undefined
  const transition = document.startViewTransition(async () => {
    saved = save()
    await saved
    await arrived(want, before)
    if (turn !== latest) return
    const after = shown()
    const kind = switchKind(before, after)
    root.dataset.themeSwitch = kind
    if (kind !== 'fade') playing = passage = { from: before, to: after, back: false }
  })
  // A newer choice skips this animation, which rejects `ready`; only a failed save matters.
  transition.ready.catch(() => {})
  await transition.finished.catch(() => {})
  if (turn === latest) {
    passage?.settle?.() // cut short on the way back, for example because the window was hidden
    playing = undefined
    delete root.dataset.themeSwitch
  }
  await saved
}
