import { Icon } from './Icon'
import { useI18n } from '../i18n'
import { SlotBoundary, usePlugins } from '../plugins/PluginProvider'

/**
 * Custom title bar (the window uses titleBarStyle: 'hidden'; Windows draws its own
 * minimise/maximise/close on the right). The bar is a drag region; controls opt out.
 */
export function TitleBar({
  title,
  dev,
  context,
  project,
  sidebarOpen,
  onToggleSidebar,
  railOpen,
  onToggleRail,
  running
}: {
  dev?: React.ReactNode
  context?: React.ReactNode
  title?: string
  project?: string
  sidebarOpen: boolean
  onToggleSidebar: () => void
  railOpen?: boolean
  onToggleRail?: () => void
  running?: boolean
}): React.JSX.Element {
  const { t, lang, setLang } = useI18n()
  const { enabled, hostFor } = usePlugins()
  return (
    <header className="titlebar">
      <div className="titlebar-left">
        <button
          type="button"
          className="icon-button"
          aria-label={sidebarOpen ? t('hideSidebar') : t('showSidebar')}
          title={sidebarOpen ? t('hideSidebarTip') : t('showSidebarTip')}
          onClick={onToggleSidebar}
        >
          <Icon name="sidebar" />
        </button>
        <span className="app-name">Antigravity</span>
      </div>
      <div className="titlebar-title">
        {project && <span className="crumb">{project}</span>}
        {project && title && <span className="crumb-sep">/</span>}
        {title && <span className="session-title">{title}</span>}
        {running && <span className="title-spinner" role="img" aria-label={t('running')} />}
      </div>
      <div className="titlebar-right">
        {dev}
        {enabled.map((p) =>
          (p.slots.titlebarItems ?? []).map((Item, i) => (
            <div className="titlebar-plugin" key={`${p.manifest.id}:${i}`}>
              <SlotBoundary pluginId={p.manifest.id}>
                <Item host={hostFor(p.manifest.id)} />
              </SlotBoundary>
            </div>
          ))
        )}
        <button
          type="button"
          className="lang-toggle"
          aria-label={t('switchLang')}
          title={t('switchLang')}
          onClick={() => setLang(lang === 'zh' ? 'en' : 'zh')}
        >
          {t('langShort')}
        </button>
        {context}
        {onToggleRail && (
          <button
            type="button"
            className={`icon-button${railOpen ? ' on' : ''}`}
            aria-label={railOpen ? t('hideRail') : t('showRail')}
            title={railOpen ? t('hideRail') : t('showRail')}
            onClick={onToggleRail}
          >
            <Icon name="rail" />
          </button>
        )}
      </div>
    </header>
  )
}
