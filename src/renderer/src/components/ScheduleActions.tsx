import { newDraft } from './schedule-fields'
import { useContext } from 'react'
import { useI18n } from '../i18n'
import { Icon } from './Icon'
import { ScheduleContext } from './schedule-context'

export function ScheduleEntry(): React.JSX.Element | null {
  const dock = useContext(ScheduleContext)?.dock
  const zh = useI18n().lang === 'zh'
  if (!dock?.id) return null
  const open = dock.active?.kind === 'schedule'
  return (
    <div className="schedule-entry">
      <button
        type="button"
        className="sidebar-settings"
        aria-expanded={open}
        onClick={() =>
          open ? dock.patch({ hidden: true }) : dock.open({ kind: 'schedule', key: 'schedule' })
        }
      >
        <Icon name="clock" size={15} />
        <span>{zh ? '定时任务' : 'Scheduled tasks'}</span>
      </button>
    </div>
  )
}

export function ScheduleMessage({ text }: { text: string }): React.JSX.Element | null {
  const dock = useContext(ScheduleContext)?.dock
  const zh = useI18n().lang === 'zh'
  if (!dock?.id) return null
  return (
    <button
      type="button"
      className="msg-action"
      data-schedule-message
      onClick={() => {
        dock.patch(
          dock.layout.scheduleDraft
            ? { scheduleRequest: text }
            : { scheduleDraft: newDraft(undefined, text) }
        )
        dock.open({ kind: 'schedule', key: 'schedule' })
      }}
    >
      <Icon name="clock" size={14} />
      <span>{zh ? '设为定时任务' : 'Schedule this'}</span>
    </button>
  )
}
