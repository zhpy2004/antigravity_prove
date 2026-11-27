import { Icon } from './Icon'
import { useI18n, type MessageKey } from '../i18n'
import type { ViewMode } from '../store'

const MODE_LABEL: Record<ViewMode, MessageKey> = {
  normal: 'viewNormal',
  thinking: 'viewThinking',
  verbose: 'viewVerbose'
}

/**
 * Custom title bar (the window uses titleBarStyle: 'hidden'; Windows draws its own
 * minimise/maximise/close on the right). The bar is a drag region; controls opt out.
 */
export function TitleBar({
  title,
  project,
  sidebarOpen,
  onToggleSidebar,
  railOpen,
  onToggleRail,
  mode,
  onCycleMode,
  running
}: {
  title?: string
  project?: string
  sidebarOpen: boolean
  onToggleSidebar: () => void
  railOpen?: boolean
  onToggleRail?: () => void
  mode?: ViewMode
  onCycleMode?: () => void
  running?: boolean
}): React.JSX.Element {
  const { t, lang, setLang } = useI18n()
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
        {mode && (
          <button
            type="button"
            className="view-mode"
            aria-label={t('viewLabel', { mode: t(MODE_LABEL[mode]) })}
            title={t('viewTip')}
            onClick={onCycleMode}
          >
            <Icon name="eye" size={14} />
            {t(MODE_LABEL[mode])}
          </button>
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
