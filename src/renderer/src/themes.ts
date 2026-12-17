import { useLayoutEffect, useState, useSyncExternalStore } from 'react'
import { LOOKS, type AppSettings, type Look, type SettingsPatch } from '../../shared/app-settings'
import type { MessageKey } from './i18n'

export type ThemeMode = 'dark' | 'light'
export interface Theme {
  id: 'starry' | 'dawn' | 'plain-dark' | 'plain-light'
  look: Look
  mode: ThemeMode
  label: MessageKey
}

export const THEMES: readonly Theme[] = [
  { id: 'starry', look: 'sky', mode: 'dark', label: 'themeStarry' },
  { id: 'dawn', look: 'sky', mode: 'light', label: 'themeDawn' },
  { id: 'plain-dark', look: 'plain', mode: 'dark', label: 'themePlainDark' },
  { id: 'plain-light', look: 'plain', mode: 'light', label: 'themePlainLight' }
]

const darkQuery = (): MediaQueryList | undefined =>
  window.matchMedia?.('(prefers-color-scheme: dark)')

/** What the page is drawn in right now (Electron's nativeTheme drives the media query). */
export const drawnMode = (): ThemeMode => (darkQuery()?.matches === false ? 'light' : 'dark')

export function useDrawnMode(): ThemeMode {
  return useSyncExternalStore((changed) => {
    const media = darkQuery()
    media?.addEventListener?.('change', changed)
    return () => media?.removeEventListener?.('change', changed)
  }, drawnMode)
}

/** The settings change that selects a theme. Following the system survives where it can. */
export function choose(theme: Theme, settings: AppSettings, drawn: ThemeMode): SettingsPatch {
  const keep = settings.theme === 'system' && theme.mode === drawn
  return { appearance: { look: theme.look }, ...(keep ? {} : { theme: theme.mode }) }
}

const KEY = 'ui.look'

/**
 * Marks the page with the style in use. The settings file is read after the first paint, so the
 * last style is remembered here to keep a Minimal user from seeing the sky flash at startup.
 */
export function useLook(saved: Look | undefined): Look {
  const [remembered] = useState<Look>(() => {
    try {
      return LOOKS.find((l) => l === localStorage.getItem(KEY)) ?? 'sky'
    } catch {
      return 'sky'
    }
  })
  const look = saved ?? remembered
  useLayoutEffect(() => {
    document.documentElement.dataset.look = look
    if (!saved) return
    try {
      localStorage.setItem(KEY, saved)
    } catch {
      /* only the first paint of the next start depends on it */
    }
  }, [look, saved])
  return look
}
