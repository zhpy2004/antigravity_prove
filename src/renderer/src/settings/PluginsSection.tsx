import { SAFE_PLUGIN_NAME } from '../../../shared/agy-cli-data'
import type { PluginInfo } from '../../../shared/plugin-api'
import type { AgyApi } from '../../../shared/ipc-contract'
import { useI18n } from '../i18n'
import { SlotBoundary, usePlugins, useRegisteredPlugins, useToast } from '../plugins/PluginProvider'

/** Actionable CLI review guidance for plugins whose hooks are marked `needs review`. */
export function PluginReviewBox({ name }: { name: string }): React.JSX.Element {
  const { t } = useI18n()
  const safe = SAFE_PLUGIN_NAME.test(name) ? name : '<name>'
  const command = `agy plugins review ${safe}`
  return (
    <div className="plugin-review">
      <span className="status-tag">{t('pluginNeedsReview')}</span>
      <p className="settings-note">{t('pluginReviewHint')}</p>
      <div className="cmd-copy-box">
        <code>{command}</code>
        <button
          type="button"
          className="code-copy"
          onClick={() => void navigator.clipboard?.writeText(command)}
        >
          {t('copy')}
        </button>
      </div>
    </div>
  )
}

/** One card per plugin the main process knows: master switch, details, and its own settings. */
export function PluginsSection({
  api,
  items
}: {
  api: AgyApi
  items?: PluginInfo[]
}): React.JSX.Element {
  const { t, lang } = useI18n()
  const { infos: all, hostFor } = usePlugins()
  const infos = items ?? all
  const registered = useRegisteredPlugins()
  const toast = useToast()

  const setEnabled = (id: string, on: boolean): void => {
    // The host broadcasts the new list once the switch has taken effect.
    api.setPluginEnabled(id, on).catch((e: unknown) => {
      console.error(`[plugins] could not switch plugin "${id}"`, e)
      toast({ text: e instanceof Error ? e.message : String(e) })
    })
  }

  return (
    <div className="settings-section">
      {!items && <h2>{t('secPlugins')}</h2>}
      {infos.length === 0 ? (
        <div className="plugin-empty">
          <p>{t('pluginsEmpty')}</p>
          <p className="settings-note">{t('pluginsEmptyHint')}</p>
        </div>
      ) : (
        <ul className="plugin-list" aria-label={t('secPlugins')}>
          {infos.map((info) => {
            const name = info.name[lang]
            const Section = registered.find((p) => p.manifest.id === info.id)?.slots.settingsSection
            return (
              <li className="plugin-card" key={info.id}>
                <div className="plugin-head">
                  <div className="plugin-meta">
                    <span className="plugin-name">{name}</span>
                    {info.private && <span className="plugin-tag">{t('pluginPrivate')}</span>}
                    <span className="plugin-version">v{info.version}</span>
                  </div>
                  <label className="plugin-switch">
                    <span aria-hidden="true">
                      {info.enabled ? t('pluginEnabled') : t('pluginDisabled')}
                    </span>
                    <input
                      type="checkbox"
                      role="switch"
                      className="switch"
                      aria-label={name}
                      checked={info.enabled}
                      onChange={(e) => setEnabled(info.id, e.target.checked)}
                    />
                  </label>
                </div>
                <p className="settings-note">{info.description[lang]}</p>
                {info.failed &&
                  (/needs[\s_-]*review/i.test(info.failed) ? (
                    <PluginReviewBox name={info.id} />
                  ) : (
                    <p className="plugin-error" role="alert">
                      {t('pluginFailed', { error: info.failed })}
                    </p>
                  ))}
                {Section && !info.failed && (
                  <div className={`plugin-body${info.enabled ? '' : ' off'}`} inert={!info.enabled}>
                    <SlotBoundary pluginId={info.id}>
                      <Section host={hostFor(info.id)} />
                    </SlotBoundary>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
