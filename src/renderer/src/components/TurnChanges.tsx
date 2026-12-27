import { memo, useContext, useMemo } from 'react'
import type { ToolItem } from '../../../shared/types'
import { OpenDiffContext } from '../file-links'
import { useI18n } from '../i18n'
import { useDisclosureState } from '../session-continuity'
import { CollapsiblePanel } from './CollapsiblePanel'
import { Diff } from './Diff'
import { Icon } from './Icon'
import { summarizeChanges } from './turn-changes'

export const TurnChanges = memo(
  function TurnChanges({
    diffs,
    sessionId,
    disclosureKey
  }: {
    diffs: ToolItem['diffs']
    sessionId?: string
    disclosureKey?: string
  }): React.JSX.Element | null {
    const [open, toggleOpen] = useDisclosureState(sessionId, disclosureKey ?? 'changes')
    const { t } = useI18n()
    const onOpenDiff = useContext(OpenDiffContext)
    const { files, totals, edits } = useMemo(() => summarizeChanges(diffs), [diffs])
    if (!files) return null
    const pathHeader = (path: string): React.JSX.Element =>
      onOpenDiff ? (
        <button type="button" className="diff-path diff-path-btn" onClick={() => onOpenDiff(path)}>
          {path}
        </button>
      ) : (
        <div className="diff-path">{path}</div>
      )
    return (
      <div className="turn-changes">
        <button type="button" className="changes-toggle" aria-expanded={open} onClick={toggleOpen}>
          <Icon name="pencil" size={16} />
          <span>{t(files === 1 ? 'activityChangedOne' : 'activityChanged', { count: files })}</span>
          {totals && (
            <span
              className="changes-counts"
              role="img"
              aria-label={t('activityLineCounts', totals)}
            >
              <span>+{totals.added}</span>
              <span>−{totals.removed}</span>
            </span>
          )}
          <Icon name="chevronRight" size={14} className="disc-chev" />
        </button>
        <CollapsiblePanel open={open}>
          {edits.map(({ edit, changes }, i) =>
            changes?.length ? (
              <div className="diff" key={i}>
                {pathHeader(edit.path)}
                <pre className="diff-body">
                  {changes.map((line, n) => (
                    <span key={n} className={`diff-line ${line.kind}`}>
                      {line.text}
                    </span>
                  ))}
                </pre>
              </div>
            ) : onOpenDiff ? (
              <div className="diff" key={i}>
                {pathHeader(edit.path)}
                <Diff {...edit} showPath={false} />
              </div>
            ) : (
              <Diff key={i} {...edit} />
            )
          )}
        </CollapsiblePanel>
      </div>
    )
  },
  // Streaming into a later turn recreates the list, not the individual edits.
  (prev, next) =>
    prev.diffs.length === next.diffs.length && prev.diffs.every((edit, i) => edit === next.diffs[i])
)
