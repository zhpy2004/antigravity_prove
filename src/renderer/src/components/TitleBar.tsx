import { Icon } from './Icon'
import type { ViewMode } from '../store'

const MODE_LABEL: Record<ViewMode, string> = {
  normal: 'Normal',
  thinking: 'Thinking',
  verbose: 'Verbose'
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
  return (
    <header className="titlebar">
      <div className="titlebar-left">
        <button
          type="button"
          className="icon-button"
          aria-label={sidebarOpen ? 'Hide sidebar' : 'Show sidebar'}
          title={`${sidebarOpen ? 'Hide' : 'Show'} sidebar (Ctrl+B)`}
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
        {running && <span className="title-spinner" role="img" aria-label="Running" />}
      </div>
      <div className="titlebar-right">
        {mode && (
          <button
            type="button"
            className="view-mode"
            aria-label={`View: ${MODE_LABEL[mode]}`}
            title="Transcript view: Normal, Thinking, Verbose (Ctrl+O)"
            onClick={onCycleMode}
          >
            <Icon name="eye" size={14} />
            {MODE_LABEL[mode]}
          </button>
        )}
        {onToggleRail && (
          <button
            type="button"
            className={`icon-button${railOpen ? ' on' : ''}`}
            aria-label={railOpen ? 'Hide session rail' : 'Show session rail'}
            title={railOpen ? 'Hide session rail' : 'Show session rail'}
            onClick={onToggleRail}
          >
            <Icon name="rail" />
          </button>
        )}
      </div>
    </header>
  )
}
