import type { AgyApi } from '../../../shared/ipc-contract'
import type { ConfigOption } from '../../../shared/types'
import type { HostState } from '../host-store'
import { useI18n, type MessageKey } from '../i18n'
import { Icon, type IconName } from '../components/Icon'
import { GeneralSection } from './GeneralSection'
import { AccountSection } from './AccountSection'
import { UsageSection } from './UsageSection'
import { AgyConfigSection } from './AgyConfigSection'
import { AboutSection } from './AboutSection'
import { ExtensionsSection, type ExtensionTab } from './ExtensionsSection'

export type SettingsSection = 'general' | 'account' | 'usage' | 'agy' | ExtensionTab | 'about'

type SettingsNav = Exclude<SettingsSection, ExtensionTab> | 'extensions'
const SECTIONS: { id: SettingsNav; label: MessageKey; icon: IconName }[] = [
  { id: 'general', label: 'secGeneral', icon: 'gear' },
  { id: 'account', label: 'secAccount', icon: 'user' },
  { id: 'usage', label: 'secUsage', icon: 'gauge' },
  { id: 'agy', label: 'secAgy', icon: 'lock' },
  { id: 'extensions', label: 'secExtensions', icon: 'puzzle' },
  { id: 'about', label: 'secAbout', icon: 'info' }
]

/** Settings in place of the chat area (the sidebar stays). Esc / Back return to the chat. */
export function SettingsPage({
  commands,
  sessionId,
  api,
  host,
  section,
  onSection,
  onClose,
  configOptions,
  loginRequest = 0,
  startLogin = false,
  onLoginShown
}: {
  commands?: string[]
  sessionId?: string
  api: AgyApi
  host: HostState
  section: SettingsSection
  onSection: (s: SettingsSection) => void
  onClose: () => void
  /** Last known mode / model / thinking lists (for the new-session defaults). */
  configOptions: ConfigOption[]
  /** Bumped by the banner's "Log in" (a new click starts the account page afresh). */
  loginRequest?: number
  /** The account page opens on the Google login step (until it has been shown once). */
  startLogin?: boolean
  onLoginShown?: () => void
}): React.JSX.Element {
  const { t } = useI18n()
  const extension = section === 'plugins' || section === 'mcp' || section === 'skills'
  const active = extension ? 'extensions' : section
  return (
    <div className="settings">
      <div className="settings-head">
        <button
          type="button"
          className="btn settings-back"
          onClick={onClose}
          aria-label={t('back')}
        >
          <Icon name="chevronLeft" size={14} />
          {t('back')}
        </button>
        <h1 className="settings-title">{t('settings')}</h1>
      </div>
      <div className="settings-body">
        <div
          className="settings-nav"
          role="tablist"
          aria-label={t('settings')}
          aria-orientation="vertical"
        >
          {SECTIONS.map((s) => (
            <button
              type="button"
              key={s.id}
              id={`settings-tab-${s.id}`}
              role="tab"
              aria-selected={active === s.id}
              aria-controls="settings-panel"
              className={active === s.id ? 'on' : undefined}
              onClick={() => onSection(s.id === 'extensions' ? 'skills' : s.id)}
            >
              <Icon name={s.icon} size={15} />
              {t(s.label)}
            </button>
          ))}
        </div>
        <div
          className="settings-panel"
          id="settings-panel"
          role="tabpanel"
          aria-labelledby={`settings-tab-${active}`}
        >
          {section === 'general' && (
            <GeneralSection host={host} configOptions={configOptions} api={api} />
          )}
          {section === 'account' && (
            <AccountSection
              key={loginRequest}
              api={api}
              host={host}
              startLogin={startLogin}
              onLoginShown={onLoginShown}
            />
          )}
          {section === 'usage' && <UsageSection api={api} host={host} />}
          {section === 'agy' && <AgyConfigSection host={host} />}
          {extension && (
            <ExtensionsSection
              commands={commands}
              key={sessionId}
              sessionId={sessionId}
              onUse={onClose}
              api={api}
              host={host}
              tab={section}
              onTab={onSection}
            />
          )}
          {section === 'about' && <AboutSection api={api} host={host} />}
        </div>
      </div>
    </div>
  )
}
