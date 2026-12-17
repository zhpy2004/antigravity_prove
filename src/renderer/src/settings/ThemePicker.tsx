import { useLayoutEffect, useRef } from 'react'
import type { AppSettings, SettingsPatch } from '../../../shared/app-settings'
import { useI18n } from '../i18n'
import { switchTheme } from '../theme-switch'
import { choose, THEMES, useDrawnMode, type Theme } from '../themes'

/** Four themes as pictures, and whether the system's light/dark picks between a pair. */
export function ThemePicker({
  settings,
  save
}: {
  settings: AppSettings
  save: (patch: SettingsPatch) => Promise<void>
}): React.JSX.Element {
  const { t } = useI18n()
  const drawn = useDrawnMode()
  const follow = settings.theme === 'system'
  const { look } = settings.appearance
  const mode = settings.theme === 'system' ? drawn : settings.theme
  // A choice can be saved a moment after the click, once an earlier one has landed.
  const now = useRef({ settings, drawn })
  useLayoutEffect(() => {
    now.current = { settings, drawn }
  }, [settings, drawn])
  const pick = (theme: Theme): void =>
    void switchTheme(theme, () => save(choose(theme, now.current.settings, now.current.drawn)))
  const setFollow = (on: boolean): void =>
    void (on ? switchTheme({ look }, () => save({ theme: 'system' })) : save({ theme: mode }))

  return (
    <div className="theme-pick">
      <div role="radiogroup" aria-label={t('theme')}>
        <span className="settings-label">{t('theme')}</span>
        <div className="theme-cards">
          {THEMES.map((theme) => (
            <label key={theme.id} className="theme-card">
              <input
                type="radio"
                name="theme"
                value={theme.id}
                checked={theme.look === look && theme.mode === mode}
                readOnly
                // click, not change: half-way back to the old theme, the new one is still checked
                onClick={() => pick(theme)}
              />
              <span className={`theme-shot shot-${theme.id}`} aria-hidden="true">
                <i />
                <i />
                <i />
                <i />
              </span>
              <span className="theme-name">{t(theme.label)}</span>
            </label>
          ))}
        </div>
      </div>
      <label className="settings-row toggle-row">
        <span>{t('themeFollow')}</span>
        <input
          type="checkbox"
          role="switch"
          className="switch"
          checked={follow}
          onChange={(e) => setFollow(e.target.checked)}
        />
      </label>
      <p className="settings-note">{t('themeFollowNote')}</p>
    </div>
  )
}
