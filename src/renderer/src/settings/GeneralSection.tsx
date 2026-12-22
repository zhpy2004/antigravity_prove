import type { AppSettings, SettingsPatch } from '../../../shared/app-settings'
import {
  extraConfigOptions,
  KNOWN_CONFIG_IDS,
  type KnownConfigId
} from '../../../shared/config-order'
import type { ConfigOption } from '../../../shared/types'
import type { HostState } from '../host-store'
import type { AgyApi } from '../../../shared/ipc-contract'
import { useI18n, type MessageKey } from '../i18n'
import { PET_COATS, petPixels } from '../pet'
import { CatalogRefreshButton } from '../components/CatalogRefreshButton'
import { GitSection } from './GitSection'
import { ThemePicker } from './ThemePicker'

function Select<T extends string>({
  label,
  sub,
  value,
  options,
  onChange
}: {
  label: string
  /** Subtle decorative label (hidden from accessible name) for raw passthrough dimensions. */
  sub?: string
  value: T | ''
  options: { value: T; label: string }[]
  onChange: (v: T) => void
}): React.JSX.Element {
  return (
    <label className="settings-row">
      <span className={sub ? 'settings-label settings-label-wrap' : 'settings-label'}>
        <span>{label}</span>
        {sub && (
          <span className="settings-label-sub" aria-hidden="true">
            {sub}
          </span>
        )}
      </span>
      <select value={value} onChange={(e) => onChange(e.target.value as T)}>
        {value === '' && <option value="" />}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  )
}

/** The app's own preferences. Saved at once; nothing here touches agy's settings. */
export function GeneralSection({
  host,
  configOptions,
  api
}: {
  host: HostState
  api: AgyApi
  configOptions: ConfigOption[]
}): React.JSX.Element {
  const { t, optionName } = useI18n()
  const { settings, updateSettings } = host
  const save = (p: SettingsPatch): void => void updateSettings(p)
  const opt = (id: string): ConfigOption | undefined => configOptions.find((o) => o.id === id)
  const choices = (o: ConfigOption): { value: string; label: string }[] =>
    o.options.map((x) => ({ value: x.value, label: optionName(o.id, x.value, x.name) }))
  const KNOWN_LABELS: Record<KnownConfigId, MessageKey> = {
    model: 'model',
    thought_level: 'thinking',
    mode: 'permissionMode'
  }
  const knownRows = KNOWN_CONFIG_IDS.map((id) => ({
    id,
    label: t(KNOWN_LABELS[id]),
    option: opt(id)
  })).filter((r): r is { id: KnownConfigId; label: string; option: ConfigOption } =>
    Boolean(r.option && r.option.options.length > 0)
  )
  const extraRows = extraConfigOptions(configOptions)
  const hasSelectableOptions = knownRows.length > 0 || extraRows.length > 0
  const notify: { key: keyof AppSettings['notifications']; label: MessageKey }[] = [
    { key: 'permission', label: 'notifyPermission' },
    { key: 'ask', label: 'notifyAsk' },
    { key: 'turnEnd', label: 'notifyTurnEnd' }
  ]

  return (
    <div className="settings-section">
      <h2>{t('secGeneral')}</h2>
      <Select
        label={t('language')}
        value={settings.lang}
        options={[
          { value: 'system', label: t('followSystem') },
          { value: 'zh', label: '中文' },
          { value: 'en', label: 'English' }
        ]}
        onChange={(lang) => save({ lang })}
      />
      <ThemePicker settings={settings} save={updateSettings} />
      <Select
        label={t('defaultView')}
        value={settings.defaultView}
        options={[
          { value: 'normal', label: t('viewNormal') },
          { value: 'thinking', label: t('viewThinking') },
          { value: 'verbose', label: t('viewVerbose') }
        ]}
        onChange={(defaultView) => save({ defaultView })}
      />

      <div className="settings-section-head">
        <h3>{t('newSessionDefaults')}</h3>
        <CatalogRefreshButton
          state={host.catalogRefresh.state}
          onClick={() => void host.refreshCatalog()}
        />
      </div>
      {!hasSelectableOptions ? (
        <p className="settings-note">{t('optionsAfterSession')}</p>
      ) : (
        <>
          {knownRows.map(({ id, label, option: o }) => {
            const saved = settings.newSession[id]
            const value =
              saved && o.options.some((x) => x.value === saved) ? saved : (o.currentValue ?? '')
            return (
              <Select
                key={id}
                label={label}
                value={value}
                options={choices(o)}
                onChange={(v) => save({ newSession: { [id]: v } })}
              />
            )
          })}
          {extraRows.map((o) => {
            const saved = settings.newSession[o.id]
            const value =
              saved && o.options.some((x) => x.value === saved) ? saved : (o.currentValue ?? '')
            return (
              <Select
                key={o.id}
                label={o.name || o.id}
                sub={t('rawOption')}
                value={value}
                options={choices(o)}
                onChange={(v) => save({ newSession: { [o.id]: v } })}
              />
            )
          })}
        </>
      )}

      <h3>{t('notificationsLabel')}</h3>
      {notify.map(({ key, label }) => (
        <label className="settings-row toggle-row" key={key}>
          <span>{t(label)}</span>
          <input
            type="checkbox"
            role="switch"
            className="switch"
            checked={settings.notifications[key]}
            onChange={(e) =>
              save({ notifications: { ...settings.notifications, [key]: e.target.checked } })
            }
          />
        </label>
      ))}

      <h3>{t('windowHeading')}</h3>
      <label className="settings-row toggle-row">
        <span>{t('closeToTray')}</span>
        <input
          type="checkbox"
          role="switch"
          className="switch"
          checked={settings.closeToTray}
          onChange={(e) => save({ closeToTray: e.target.checked })}
        />
      </label>

      <h3>{t('appearance')}</h3>
      <label className="settings-row toggle-row">
        <span>{t('pet')}</span>
        <input
          type="checkbox"
          role="switch"
          className="switch"
          checked={settings.appearance.pet}
          onChange={(e) => save({ appearance: { pet: e.target.checked } })}
        />
      </label>
      <div
        className="settings-row coat-pick"
        role="radiogroup"
        aria-label={t('petCoat')}
        aria-disabled={!settings.appearance.pet}
      >
        <span className="settings-label">{t('petCoat')}</span>
        <span className="coat-swatches">
          {PET_COATS.map((coat) => (
            <label
              key={coat}
              className={`coat-swatch${settings.appearance.petCoat === coat ? ' on' : ''}`}
            >
              <input
                type="radio"
                name="pet-coat"
                value={coat}
                checked={settings.appearance.petCoat === coat}
                disabled={!settings.appearance.pet}
                onChange={() => save({ appearance: { petCoat: coat } })}
              />
              <span className={`pet-sprite pet-${coat}`} aria-hidden="true">
                <svg width="36" height="30" viewBox="0 0 48 40" shapeRendering="crispEdges">
                  {petPixels('idle').map((p) => (
                    <rect
                      key={`${p.x}-${p.y}`}
                      className={`px-${p.ch}`}
                      x={p.x * 4}
                      y={p.y * 4}
                      width="4"
                      height="4"
                    />
                  ))}
                </svg>
              </span>
              {t(coat === 'purple' ? 'petCoatPurple' : 'petCoatBlack')}
            </label>
          ))}
        </span>
      </div>

      <GitSection host={host} api={api} />
    </div>
  )
}
