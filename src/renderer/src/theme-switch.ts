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
async function arrived(want: Partial<Shown>, before: Shown): Promise<void> {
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
  /** Playing backwards, with the first theme not saved yet: saving redraws the page. */
  wayBack?: { write: () => void; cancel: () => void }
  /** The first theme has been saved, so this change can no longer be turned forwards. */
  written?: boolean
}
let playing: Passage | undefined
let latest = 0
/** A way back being saved, until the page shows it. A later choice is saved after it. */
let writing: Promise<void> | undefined

/** How long before the end of the way back to save; the theme needs a moment to arrive. */
const SAVE_AHEAD_MS = 120

function reverse(): number {
  const animations = document
    .getAnimations()
    .filter((a) => /^theme-/.test((a as CSSAnimation).animationName ?? ''))
  animations.forEach((a) => a.reverse())
  return Number(animations[0]?.currentTime ?? 0)
}

/** Plays the change backwards and saves the first theme near the end. Resolves if cancelled. */
function turnBack(passage: Passage, save: () => Promise<void>): Promise<void> {
  const left = reverse()
  return new Promise((resolve, reject) => {
    const leave = (): void => {
      clearTimeout(timer)
      passage.wayBack = undefined
    }
    const write = (): void => {
      leave()
      passage.written = true
      const saved = save()
      saved.then(resolve, reject)
      const settled = saved
        .then(() => arrived(passage.from, passage.to))
        .catch(() => {}) // reported to the caller above
        .finally(() => {
          if (writing === settled) writing = undefined
        })
      writing = settled
    }
    const cancel = (): void => {
      leave()
      resolve()
    }
    const timer = setTimeout(write, Math.max(0, left - SAVE_AHEAD_MS))
    passage.wayBack = { write, cancel }
  })
}

/** Saves a theme choice and plays the change. `mode` is left out when the system decides it. */
export async function switchTheme(want: Wanted, save: () => Promise<void>): Promise<void> {
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  const animate = !still && !document.hidden && !!document.startViewTransition
  if (animate && playing) {
    const { wayBack, written } = playing
    if (same(want, playing.from)) return wayBack || written ? undefined : turnBack(playing, save)
    if (same(want, playing.to) && !written) {
      if (wayBack) reverse()
      return wayBack?.cancel()
    }
  }
  playing?.wayBack?.cancel()
  playing = undefined
  if (!animate) return save()

  const turn = ++latest
  if (writing) {
    await writing
    if (turn !== latest) return // a newer choice is waiting too, and only the last one counts
  }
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
    if (kind !== 'fade') playing = passage = { from: before, to: after }
  })
  // A newer choice skips this animation, which rejects `ready`; only a failed save matters.
  transition.ready.catch(() => {})
  await transition.finished.catch(() => {})
  if (turn === latest) {
    passage?.wayBack?.write() // cut short on the way back, for example because the window was hidden
    playing = undefined
    delete root.dataset.themeSwitch
  }
  await saved
}
