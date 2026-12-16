import { useState, type ReactNode } from 'react'
import type { ToolItem, TranscriptItem } from '../../../shared/types'
import { useI18n, type Translate } from '../i18n'
import { Icon, type IconName } from './Icon'
import { activitySteps, type TurnRow } from './turn-activity'
import { formatElapsed } from './useElapsed'
import { TurnChanges } from './TurnChanges'

function Disclosure({
  icon,
  label,
  children,
  className = 'activity-step'
}: {
  icon: IconName
  label: string
  children: ReactNode
  className?: string
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <div className={className}>
      <button
        type="button"
        className="activity-toggle"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Icon name={icon} size={16} />
        <span>{label}</span>
        <Icon name={open ? 'chevronDown' : 'chevronRight'} size={14} />
      </button>
      {open && <div className="activity-trail">{children}</div>}
    </div>
  )
}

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
  if (row.live) {
    const calls = row.steps.filter((step) => step.type === 'tool')
    if (calls.length) {
      const batches = ['read', 'edit']
        .map((kind) => calls.filter((call) => call.kind === kind))
        .filter((group) => group.length > 1)
      if (batches.length) return batches.map((group) => groupLabel(group, t)[1]).join(' · ')
      return t(calls.length === 1 ? 'activityOneCall' : 'activityCalls', { count: calls.length })
    }
  }
  return t('activityDetails')
}

type RenderItem = (item: TranscriptItem, finalDiffs?: ToolItem['diffs']) => ReactNode

function ActivityTrail({
  steps,
  render
}: {
  steps: TranscriptItem[]
  render: RenderItem
}): React.JSX.Element {
  const { t } = useI18n()
  return (
    <>
      {activitySteps(steps).map((step) => {
        if (!Array.isArray(step)) {
          if (step.type !== 'thought') return render(step)
          return (
            <Disclosure key={step.id} icon="sparkle" label={t('activityThought')}>
              {render(step)}
            </Disclosure>
          )
        }
        if (step.length === 1) return render(step[0])
        const [icon, label] = groupLabel(step, t)
        return (
          <Disclosure key={step[0].id} icon={icon} label={label}>
            {step.map((tool) => render(tool))}
          </Disclosure>
        )
      })}
    </>
  )
}

/** The live trail can be inspected in place. On completion it starts closed, once. */
export function TurnActivity({
  rows,
  render
}: {
  rows: TurnRow[]
  render: RenderItem
}): React.JSX.Element {
  const { t } = useI18n()
  return (
    <>
      {rows.map((row) => {
        if (row.kind === 'item') return render(row.item, row.finalDiffs)
        if (row.kind === 'changes')
          return <TurnChanges key={`changes:${row.id}`} diffs={row.diffs} />
        const first = row.steps[0]
        if (row.steps.length === 1 && first.type === 'thought' && row.durationMs === undefined) {
          return (
            <Disclosure
              key={`thought:${first.id}:${row.live}`}
              icon="sparkle"
              label={t('activityThought')}
            >
              {render(first)}
            </Disclosure>
          )
        }
        return (
          <Disclosure
            key={`activity:${first.id}:${row.live}`}
            className={row.live ? 'turn-activity live' : 'turn-activity'}
            icon={row.live ? 'activity' : 'clock'}
            label={heading(row, t)}
          >
            <ActivityTrail steps={row.steps} render={render} />
          </Disclosure>
        )
      })}
    </>
  )
}
