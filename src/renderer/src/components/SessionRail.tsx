import { useRef, useState } from 'react'
import type { ActivitySnapshot } from '../../../shared/activity'
import type { AgyApi } from '../../../shared/ipc-contract'
import type { ChangesSummary, PrInfo } from '../../../shared/git-types'
import type { SessionSummary, SessionView } from '../../../shared/types'
import { ActivityCard } from './ActivityCard'
import { ChangesCard } from './ChangesCard'
import { ContextCard } from './ContextCard'
import { FilesCard, SessionCard } from './RailCards'
import {
  readRailCardStates,
  writeRailCardStates,
  type RailCardKey,
  type RailCardStates
} from './rail-state'
import { useI18n } from '../i18n'

/**
 * Right-hand session rail (shown/hidden from the title bar): context use, the session's
 * folder / model / mode, the files it touched, and its git changes.
 */
export function SessionRail({
  view,
  api,
  summary = null,
  onOpenDiff = () => {},
  onOpenActivity = () => {},
  activitySnapshot,
  pr = null,
  row
}: {
  view: SessionView
  api: AgyApi
  summary?: ChangesSummary | null
  onOpenDiff?: (path?: string) => void
  onOpenActivity?: (itemId?: string) => void
  activitySnapshot?: ActivitySnapshot
  /** The PR bound to the session's branch, shown at the bottom of the Changes card. */
  pr?: PrInfo | null
  /** The session's sidebar row (worktree annotation). */
  row?: SessionSummary
}): React.JSX.Element {
  const { t } = useI18n()
  const [cardStates, setCardStates] = useState<RailCardStates>(readRailCardStates)
  const cardStatesRef = useRef(cardStates)
  const toggleCard = (key: RailCardKey): void => {
    const next = { ...cardStatesRef.current, [key]: !cardStatesRef.current[key] }
    cardStatesRef.current = next
    writeRailCardStates(next)
    setCardStates(next)
  }
  return (
    <aside className="rail" aria-label={t('sessionRail')}>
      <ContextCard
        usage={view.usage}
        items={view.items}
        sessionId={view.sessionId}
        api={api}
        open={cardStates.context}
        onToggle={() => toggleCard('context')}
      />
      <ActivityCard
        sessionId={view.sessionId}
        api={api}
        running={view.running}
        snapshot={activitySnapshot}
        onOpenOverview={() => onOpenActivity()}
        onOpenItem={(item) => onOpenActivity(item.id)}
      />
      <ChangesCard
        view={view}
        summary={summary}
        onOpenDiff={onOpenDiff}
        pr={pr}
        api={api}
        open={cardStates.changes}
        onToggle={() => toggleCard('changes')}
      />
      <FilesCard
        view={view}
        sessionId={view.sessionId}
        api={api}
        open={cardStates.files}
        onToggle={() => toggleCard('files')}
      />
      <SessionCard
        view={view}
        api={api}
        summary={summary}
        row={row}
        open={cardStates.session}
        onToggle={() => toggleCard('session')}
      />
    </aside>
  )
}
