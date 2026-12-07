import { Icon } from './Icon'
import { useI18n, type MessageKey } from '../i18n'
import type { ViewMode } from '../store'
import { SlotBoundary, usePlugins } from '../plugins/PluginProvider'

const VIEWS: { mode: ViewMode; label: MessageKey; tip: MessageKey }[] = [
  { mode: 'normal', label: 'viewNormal', tip: 'viewNormalTip' },
  { mode: 'thinking', label: 'viewThinking', tip: 'viewThinkingTip' },
  { mode: 'verbose', label: 'viewVerbose', tip: 'viewVerboseTip' }
]

/**
 * Custom title bar (the window uses titleBarStyle: 'hidden'; Windows draws its own
 * minimise/maximise/close on the right). The bar is a drag region; controls opt out.
 */
export function TitleBar({
  title,
  dev,
  project,
  sidebarOpen,
  onToggleSidebar,
  railOpen,
  onToggleRail,
  mode,
  onModeChange,
  running
}: {
  dev?: React.ReactNode
  title?: string
  project?: string
  sidebarOpen: boolean
  onToggleSidebar: () => void
  railOpen?: boolean
  onToggleRail?: () => void
  mode?: ViewMode
  onModeChange?: (mode: ViewMode) => void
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
        {mode && (
          <div className="view-switch" role="radiogroup" aria-label={t('viewLabel')}>
            {VIEWS.map((v) => (
              <button
                type="button"
                key={v.mode}
                role="radio"
                aria-checked={mode === v.mode}
                className={mode === v.mode ? 'on' : undefined}
                title={t(v.tip)}
                onClick={() => onModeChange?.(v.mode)}
              >
                {t(v.label)}
              </button>
            ))}
          </div>
        )}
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
