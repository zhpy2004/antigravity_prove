import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { DEFAULT_SETTINGS, mergeSettings, type SettingsPatch } from '../../src/shared/app-settings'
import App from '../../src/renderer/src/App'
import { switchKind, switchTheme } from '../../src/renderer/src/theme-switch'
import { choose, THEMES } from '../../src/renderer/src/themes'
import { ThemePicker } from '../../src/renderer/src/settings/ThemePicker'
import { fakeApi } from './helpers'

const [starry, dawn, plainDark, plainLight] = THEMES
const root = document.documentElement

afterEach(() => {
  vi.unstubAllGlobals()
  Reflect.deleteProperty(document, 'startViewTransition')
  delete root.dataset.themeSwitch
  delete root.dataset.look
})

test('choosing a theme keeps following the system only when its light/dark already matches', () => {
  const follow = DEFAULT_SETTINGS
  expect(choose(plainDark, follow, 'dark')).toEqual({ appearance: { look: 'plain' } })
  expect(choose(dawn, follow, 'dark')).toEqual({ appearance: { look: 'sky' }, theme: 'light' })
  expect(choose(starry, { ...follow, theme: 'light' }, 'light')).toEqual({
    appearance: { look: 'sky' },
    theme: 'dark'
  })
})

test('the picker saves the theme and marks the page', async () => {
  const api = fakeApi()
  render(<App api={api} />)
  await userEvent.click(await screen.findByRole('button', { name: 'Settings' }))
  expect(screen.getAllByRole('radio', { name: /Starry|Dawn|Minimal/ })).toHaveLength(4)
  await userEvent.click(screen.getByRole('radio', { name: 'Minimal light' }))
  expect(api.updateSettings).toHaveBeenCalledWith({ appearance: { look: 'plain' }, theme: 'light' })
  expect(screen.getByRole('radio', { name: 'Minimal light' })).toBeChecked()
  expect(screen.getByRole('switch', { name: 'Match system light and dark' })).not.toBeChecked()
  expect(root.dataset.look).toBe('plain')
})

test('the first paint has the saved style, before the settings arrive', () => {
  window.history.replaceState(null, '', '?look=plain')
  const api = fakeApi()
  api.getSettings = () => new Promise(() => {})
  render(<App api={api} />)
  expect(root.dataset.look).toBe('plain')
  window.history.replaceState(null, '', '/')
})

test('only Starry night and Dawn change like night and day', () => {
  expect(switchKind(starry, dawn)).toBe('day')
  expect(switchKind(dawn, starry)).toBe('night')
  expect(switchKind(starry, plainDark)).toBe('fade')
  expect(switchKind(plainDark, plainLight)).toBe('fade')
  expect(switchKind(plainLight, dawn)).toBe('fade')
})

/** Runs the update callback like the browser does, and lets the test end the animation. */
function stubTransitions(): { end: () => void } {
  let end = (): void => {}
  document.startViewTransition = ((update: () => Promise<void>) => {
    const done = update()
    return {
      ready: done,
      finished: Promise.all([done, new Promise<void>((r) => (end = r))]).then(() => {})
    }
  }) as unknown as typeof document.startViewTransition
  return { end: () => end() }
}

test('the animation starts once both halves of the theme have arrived', async () => {
  let dark = true
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('dark') && dark }))
  root.dataset.look = 'sky'
  const t = stubTransitions()
  const run = switchTheme(dawn, async () => void setTimeout(() => (dark = false), 40))
  await new Promise((r) => setTimeout(r, 15))
  expect(root.dataset.themeSwitch).toBeUndefined()
  await waitFor(() => expect(root.dataset.themeSwitch).toBe('day'))
  t.end()
  await run
  expect(root.dataset.themeSwitch).toBeUndefined()
})

test('reduced motion and a failed save: no animation, and the failure is reported', async () => {
  const start = vi.fn()
  document.startViewTransition = start
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  const save = vi.fn(async () => {})
  await switchTheme(dawn, save)
  expect(save).toHaveBeenCalledOnce()
  expect(start).not.toHaveBeenCalled()
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  stubTransitions()
  await expect(switchTheme(dawn, () => Promise.reject(Error('disk full')))).rejects.toThrow('disk')
})

/** A change from Starry night to Dawn, stopped with `left` ms to play if it is turned back. */
async function changeToDawn(left = 800) {
  vi.useFakeTimers()
  let dark = true
  const listeners = new Set<() => void>()
  vi.stubGlobal('matchMedia', (q: string) => ({
    get matches() {
      return q.includes('dark') && dark
    },
    addEventListener: (_: string, f: () => void) => listeners.add(f),
    removeEventListener: (_: string, f: () => void) => listeners.delete(f)
  }))
  root.dataset.look = 'sky'
  const t = stubTransitions()
  const reverse = vi.fn()
  document.getAnimations = () =>
    [{ animationName: 'theme-in', currentTime: left, reverse }] as unknown as Animation[]
  const saves: string[] = []
  const draw = (mode: 'dark' | 'light'): void => {
    dark = mode === 'dark'
    listeners.forEach((f) => f())
  }
  /** Saves at once; the page follows 40 ms later, as it does through the main process. */
  const save = (mode: 'dark' | 'light') => async () => {
    saves.push(mode)
    setTimeout(() => draw(mode), 40)
  }
  return { t, reverse, saves, save, draw }
}

const start = async (p: Promise<void>): Promise<Promise<void>[]> => {
  await vi.advanceTimersByTimeAsync(100)
  expect(root.dataset.themeSwitch).toBe('day')
  return [p] // in an array, so that awaiting this does not await the change itself
}

describe('turning a change back', () => {
  afterEach(async () => {
    await vi.advanceTimersByTimeAsync(2000) // let a save that is still landing finish
    vi.useRealTimers()
    Reflect.deleteProperty(document, 'getAnimations')
  })

  test('plays backwards and saves the first theme near the end', async () => {
    const { t, reverse, saves, save } = await changeToDawn(800)
    const [run] = await start(switchTheme(dawn, save('light')))
    const back = switchTheme(starry, save('dark'))
    expect(reverse).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(600)
    expect(saves).toEqual(['light']) // saving now would redraw the page mid-change
    await vi.advanceTimersByTimeAsync(100)
    expect(saves).toEqual(['light', 'dark'])
    await back
    t.end()
    await run
    expect(saves).toEqual(['light', 'dark'])
    expect(root.dataset.themeSwitch).toBeUndefined()
  })

  test('forwards again before the save: the way back ends without saving', async () => {
    const { t, reverse, saves, save } = await changeToDawn(800)
    const [run] = await start(switchTheme(dawn, save('light')))
    const back = switchTheme(starry, save('dark'))
    await switchTheme(dawn, save('light'))
    await back
    expect(reverse).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(2000)
    t.end()
    await run
    expect(saves).toEqual(['light'])
  })

  test('another theme before the save: the way back ends without saving', async () => {
    const { t, saves, save } = await changeToDawn(800)
    await start(switchTheme(dawn, save('light')))
    const back = switchTheme(starry, save('dark'))
    const plain = switchTheme(plainLight, async () => {
      saves.push('plain')
      root.dataset.look = 'plain'
    })
    await back
    await vi.advanceTimersByTimeAsync(2000)
    t.end()
    await plain
    expect(saves).toEqual(['light', 'plain'])
  })

  test('forwards again after the save: the last choice is saved last and played', async () => {
    const { t, saves, save } = await changeToDawn(800)
    await start(switchTheme(dawn, save('light')))
    void switchTheme(starry, save('dark'))
    await vi.advanceTimersByTimeAsync(690) // saved, but not shown yet and still playing
    expect(saves).toEqual(['light', 'dark'])
    const again = switchTheme(dawn, save('light'))
    await vi.advanceTimersByTimeAsync(200)
    expect(saves).toEqual(['light', 'dark', 'light'])
    expect(root.dataset.themeSwitch).toBe('day')
    t.end()
    await again
    expect(matchMedia('(prefers-color-scheme: dark)').matches).toBe(false)
    expect(root.dataset.themeSwitch).toBeUndefined()
  })

  test('several choices while the way back is being saved: only the last one counts', async () => {
    const { t, saves, save } = await changeToDawn(800)
    await start(switchTheme(dawn, save('light')))
    void switchTheme(starry, save('dark'))
    await vi.advanceTimersByTimeAsync(690)
    const skipped = switchTheme(dawn, save('light'))
    const last = switchTheme(starry, save('dark'))
    await vi.advanceTimersByTimeAsync(800)
    await skipped
    t.end()
    await last
    expect(saves).toEqual(['light', 'dark', 'dark'])
  })

  test('a failed save on the way back is reported and does not block the next choice', async () => {
    const { t, saves, save } = await changeToDawn(800)
    await start(switchTheme(dawn, save('light')))
    const back = switchTheme(starry, () => Promise.reject(Error('disk full')))
    const failed = expect(back).rejects.toThrow('disk full')
    await vi.advanceTimersByTimeAsync(690)
    await failed
    const next = switchTheme(dawn, save('light'))
    await vi.advanceTimersByTimeAsync(800)
    t.end()
    await next
    expect(saves).toEqual(['light', 'light'])
  })

  test('cut short on the way back, the first theme is still saved', async () => {
    const { t, saves, save } = await changeToDawn(1500)
    const [run] = await start(switchTheme(dawn, save('light')))
    const back = switchTheme(starry, save('dark'))
    t.end()
    await Promise.all([run, back])
    expect(saves).toEqual(['light', 'dark'])
  })

  test('the picker decides what to save when it saves, not when it was clicked', async () => {
    const { t, draw } = await changeToDawn(800)
    const patches: SettingsPatch[] = []
    function Harness(): React.JSX.Element {
      const [settings, setSettings] = useState(DEFAULT_SETTINGS) // follows the system
      return (
        <ThemePicker
          settings={settings}
          save={async (patch) => {
            patches.push(patch)
            setSettings((s) => mergeSettings(s, patch))
            setTimeout(() => act(() => draw(patch.theme === 'dark' ? 'dark' : 'light')), 40)
          }}
        />
      )
    }
    draw('light') // the system is light, so this is Dawn
    render(<Harness />)
    const wait = (ms: number): Promise<void> => act(() => vi.advanceTimersByTimeAsync(ms))
    const click = (name: string): void => void fireEvent.click(screen.getByRole('radio', { name }))
    click('Starry night')
    await wait(100)
    click('Dawn')
    await wait(690) // Dawn is being saved
    click('Starry night')
    await wait(300)
    expect(patches.map((p) => p.theme)).toEqual(['dark', 'light', 'dark'])
    expect(screen.getByRole('radio', { name: 'Starry night' })).toBeChecked()
    t.end()
  })
})

test('in the offline prototype a chosen theme also decides what matchMedia reports', async () => {
  const system = Object.assign(new EventTarget(), { matches: true, media: 'dark' })
  const light = Object.assign(new EventTarget(), { matches: false, media: 'light' })
  vi.stubGlobal('matchMedia', (q: string) => (q.includes('dark') ? system : light))
  vi.resetModules()
  const { theme } = await import('../../src/renderer/src/prototype/native')
  const { drawnMode } = await import('../../src/renderer/src/themes')
  const changed = vi.fn()
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', changed)
  expect(drawnMode()).toBe('dark')
  theme('light')
  expect(drawnMode()).toBe('light')
  expect(changed).toHaveBeenCalledTimes(1)
  system.dispatchEvent(new Event('change')) // the system no longer decides
  expect(changed).toHaveBeenCalledTimes(1)
  theme('system')
  expect(drawnMode()).toBe('dark')
  expect(changed).toHaveBeenCalledTimes(2)
})
