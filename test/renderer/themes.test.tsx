import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '../../src/shared/app-settings'
import App from '../../src/renderer/src/App'
import { switchKind, switchTheme } from '../../src/renderer/src/theme-switch'
import { choose, THEMES } from '../../src/renderer/src/themes'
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

test('the picker saves the theme, marks the page and remembers the style', async () => {
  const api = fakeApi()
  render(<App api={api} />)
  await userEvent.click(await screen.findByRole('button', { name: 'Settings' }))
  expect(screen.getAllByRole('radio', { name: /Starry|Dawn|Minimal/ })).toHaveLength(4)
  await userEvent.click(screen.getByRole('radio', { name: 'Minimal light' }))
  expect(api.updateSettings).toHaveBeenCalledWith({ appearance: { look: 'plain' }, theme: 'light' })
  expect(screen.getByRole('radio', { name: 'Minimal light' })).toBeChecked()
  expect(screen.getByRole('switch', { name: 'Match system light and dark' })).not.toBeChecked()
  expect(root.dataset.look).toBe('plain')
  expect(localStorage.getItem('ui.look')).toBe('plain')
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

test('choosing the first theme again half-way plays the change backwards, then saves', async () => {
  let dark = true
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('dark') && dark }))
  root.dataset.look = 'sky'
  const t = stubTransitions()
  const reverse = vi.fn()
  document.getAnimations = () =>
    [{ animationName: 'theme-in', currentTime: 200, reverse }] as unknown as Animation[]
  const run = switchTheme(dawn, async () => void (dark = false))
  await waitFor(() => expect(root.dataset.themeSwitch).toBe('day'))

  const first = vi.fn(async () => void (dark = true))
  const back = switchTheme(starry, first)
  expect(reverse).toHaveBeenCalledTimes(1)
  expect(first).not.toHaveBeenCalled() // saving now would redraw the page mid-change
  await switchTheme(dawn, vi.fn()) // changed their mind again: forwards, nothing to save
  expect(reverse).toHaveBeenCalledTimes(2)
  await new Promise((r) => setTimeout(r, 120))
  expect(first).not.toHaveBeenCalled()

  void back
  const last = vi.fn(async () => void (dark = true))
  await switchTheme(starry, last)
  expect(last).toHaveBeenCalledOnce()
  t.end()
  await run
  expect(last).toHaveBeenCalledOnce()
  expect(root.dataset.themeSwitch).toBeUndefined()
  Reflect.deleteProperty(document, 'getAnimations')
})

test('a change cut short on the way back still saves the first theme', async () => {
  let dark = true
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('dark') && dark }))
  root.dataset.look = 'sky'
  const t = stubTransitions()
  document.getAnimations = () =>
    [{ animationName: 'theme-in', currentTime: 1500, reverse: vi.fn() }] as unknown as Animation[]
  const run = switchTheme(dawn, async () => void (dark = false))
  await waitFor(() => expect(root.dataset.themeSwitch).toBe('day'))
  const save = vi.fn(async () => void (dark = true))
  const back = switchTheme(starry, save)
  t.end()
  await Promise.all([run, back])
  expect(save).toHaveBeenCalledOnce()
  Reflect.deleteProperty(document, 'getAnimations')
})
