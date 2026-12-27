import { Fragment, memo, type ReactNode } from 'react'
import type { ToolItem, TranscriptItem } from '../../../shared/types'
import { useI18n, type Translate } from '../i18n'
import { useDisclosureState } from '../session-continuity'
import { ActivityStepBody } from './ActivityStepBody'
import { CollapsiblePanel } from './CollapsiblePanel'
import { Icon, type IconName } from './Icon'
import { KIND_ICON, toolLineLabel } from './tool-label'
import { activitySteps, type TurnRow } from './turn-activity'
import { formatElapsed } from './useElapsed'
import { TurnChanges } from './TurnChanges'

const Disclosure = memo(function Disclosure({
  sessionId,
  disclosureKey,
  icon,
  label,
  children,
  className = 'activity-step',
  bodyClassName = 'activity-trail'
}: {
  sessionId?: string
  disclosureKey: string
  icon: IconName
  label: string
  children: ReactNode
  className?: string
  bodyClassName?: string
}): React.JSX.Element {
  const [open, toggleOpen] = useDisclosureState(sessionId, disclosureKey)
  return (
    <div className={className}>
      <button type="button" className="activity-toggle" aria-expanded={open} onClick={toggleOpen}>
        <Icon name={icon} size={16} />
        <span>{label}</span>
        <Icon name="chevronRight" size={14} className="disc-chev" />
      </button>
      <CollapsiblePanel open={open}>
        <div className={bodyClassName}>{children}</div>
      </CollapsiblePanel>
    </div>
  )
})

const ActivityToolStep = memo(function ActivityToolStep({
  sessionId,
  item,
  onOpenActivity
}: {
  sessionId?: string
  item: ToolItem
  onOpenActivity?: (item: ToolItem) => void
}): React.JSX.Element {
  const { t, lang } = useI18n()
  const [open, toggleOpen] = useDisclosureState(sessionId, `tool:${item.id}`)
  const path = item.paths[0]
  const line = toolLineLabel(item, t, lang)
  return (
    <div
      className={`activity-step tool-row status-completed${open ? ' open' : ''}`}
      data-testid="tool-row"
    >
      <button type="button" className="tool-line" aria-expanded={open} onClick={toggleOpen}>
        <Icon name={KIND_ICON[item.kind] ?? 'tool'} />
        <span className="tool-summary" title={path ?? item.title}>
          {line}
        </span>
      </button>
      <CollapsiblePanel open={open}>
        <div className="step-body">
          <ActivityStepBody calls={[item]} onOpenActivity={onOpenActivity} />
        </div>
      </CollapsiblePanel>
    </div>
  )
})

function groupLabel(calls: ToolItem[], t: Translate): [IconName, string] {
  const kind = calls[0].kind
  const count = calls.length
  if (kind === 'execute') return ['terminal', t('activityCommands', { count })]
  if (kind === 'search') return ['search', t('activitySearches', { count })]
  const read = kind === 'read'
  const files = new Set(calls.flatMap((call) => call.paths))
  const known = files.size > 1 && calls.every((call) => call.paths.length)
  return [
    read ? 'file' : 'pencil',
    known
      ? t(read ? 'activityReads' : 'activityEdits', { count: files.size })
      : t(read ? 'activityReadCalls' : 'activityEditCalls', { count })
  ]
}

function heading(row: Extract<TurnRow, { kind: 'activity' }>, t: Translate): string {
  if (row.durationMs !== undefined) {
    return t('activityWorked', { time: formatElapsed(Math.floor(row.durationMs / 1000), t) })
  }
  return t('activityDetails')
}

type RenderItem = (
  item: TranscriptItem,
  finalDiffs?: ToolItem['diffs'],
  onOpenActivity?: (item: ToolItem) => void,
  turnDurationMs?: number
) => ReactNode

const ActivityTrail = memo(function ActivityTrail({
  sessionId,
  steps,
  render,
  onOpenActivity
}: {
  sessionId?: string
  steps: TranscriptItem[]
  render: RenderItem
  onOpenActivity?: (item: ToolItem) => void
}): React.JSX.Element {
  const { t } = useI18n()
  return (
    <>
      {activitySteps(steps).map((step) => {
        if (!Array.isArray(step)) {
          if (step.type === 'tool') {
            return (
              <ActivityToolStep
                key={step.id}
                sessionId={sessionId}
                item={step}
                onOpenActivity={onOpenActivity}
              />
            )
          }
          if (step.type !== 'thought') return render(step, undefined, onOpenActivity)
          return (
            <Disclosure
              key={step.id}
              sessionId={sessionId}
              disclosureKey={`thought:${step.id}`}
              icon="sparkle"
              label={t('activityThought')}
              bodyClassName="step-body"
            >
              {render(step, undefined, onOpenActivity)}
            </Disclosure>
          )
        }
        if (step.length === 1) {
          return (
            <ActivityToolStep
              key={step[0].id}
              sessionId={sessionId}
              item={step[0]}
              onOpenActivity={onOpenActivity}
            />
          )
        }
        const [icon, label] = groupLabel(step, t)
        return (
          <Disclosure
            key={step[0].id}
            sessionId={sessionId}
            disclosureKey={`group:${step[0].id}`}
            icon={icon}
            label={label}
            bodyClassName="step-body"
          >
            <ActivityStepBody calls={step} onOpenActivity={onOpenActivity} />
          </Disclosure>
        )
      })}
    </>
  )
})

/** The live trail streams directly. On completion it folds into one closed summary. */
export const TurnActivity = memo(function TurnActivity({
  sessionId,
  rows,
  render,
  onOpenActivity
}: {
  sessionId?: string
  rows: TurnRow[]
  render: RenderItem
  onOpenActivity?: (item: ToolItem) => void
}): React.JSX.Element {
  const { t } = useI18n()
  return (
    <>
      {rows.map((row) => {
        if (row.kind === 'item')
          return render(row.item, row.finalDiffs, onOpenActivity, row.turnDurationMs)
        if (row.kind === 'changes')
          return (
            <TurnChanges
              key={`changes:${row.id}`}
              diffs={row.diffs}
              sessionId={sessionId}
              disclosureKey={`changes:${row.id}`}
            />
          )
        if (row.kind === 'wakeup') {
          return (
            <div key={`wakeup:${row.id}`} className="wakeup-divider" role="separator">
              {t('wakeupDivider')}
            </div>
          )
        }
        const first = row.steps[0]
        if (row.live) {
          return (
            <Fragment key={`live:${first.id}`}>
              <ActivityTrail
                sessionId={sessionId}
                steps={row.steps}
                render={render}
                onOpenActivity={onOpenActivity}
              />
            </Fragment>
          )
        }
        if (row.steps.length === 1 && first.type === 'thought') {
          return (
            <Disclosure
              key={`thought:${first.id}`}
              sessionId={sessionId}
              disclosureKey={`thought:${first.id}`}
              icon="sparkle"
              label={t('activityThought')}
              bodyClassName="step-body"
            >
              {render(first, undefined, onOpenActivity)}
            </Disclosure>
          )
        }
        return (
          <Disclosure
            key={`activity:${first.id}`}
            sessionId={sessionId}
            disclosureKey={`activity:${first.id}`}
            className="turn-activity"
            icon="clock"
            label={heading(row, t)}
          >
            <ActivityTrail
              sessionId={sessionId}
              steps={row.steps}
              render={render}
              onOpenActivity={onOpenActivity}
            />
          </Disclosure>
        )
      })}
    </>
  )
})
