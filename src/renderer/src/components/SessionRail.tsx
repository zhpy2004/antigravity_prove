import type { AgyApi } from '../../../shared/ipc-contract'
import type { SessionView } from '../../../shared/types'
import { ContextCard } from './ContextCard'
import { FilesCard, SessionCard } from './RailCards'
import { useI18n } from '../i18n'

/**
 * Right-hand session rail (shown/hidden from the title bar): context use, the session's
 * folder / model / mode, and the files it touched. More cards arrive in later milestones.
 */
export function SessionRail({ view, api }: { view: SessionView; api: AgyApi }): React.JSX.Element {
  const { t } = useI18n()
  return (
    <aside className="rail" aria-label={t('sessionRail')}>
      <ContextCard usage={view.usage} sessionId={view.sessionId} api={api} />
      <SessionCard view={view} />
      <FilesCard view={view} />
    </aside>
  )
}
