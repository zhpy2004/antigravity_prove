import { useState, useEffect, useRef } from 'react'
import { ScheduleEditor, ScheduleList } from './ScheduleViews'
import { ConfirmDialog } from './ConfirmDialog'
import { newDraft, upcoming, type ScheduleDraft } from './schedule-fields'
import type { Schedule, ScheduleInput, WorkState } from '../../../shared/work'
import type { ConfigOption, SessionView } from '../../../shared/types'
import type { Dock } from './dev-dock'
import type { Run } from './WorkPanel'

function localTime(time: number): string {
  const date = new Date(time)
  return new Date(time - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}

export function SchedulesPanel({
  dock,
  view,
  catalogOptions,
  state,
  run,
  busy,
  zh,
  onActivate
}: {
  dock: Dock
  view: SessionView
  catalogOptions?: ConfigOption[]
  state: WorkState
  run: Run
  busy: boolean
  zh: boolean
  onActivate: (id: string) => void
}): React.JSX.Element {
  const [mounts, setMounts] = useState<string[]>([])
  const [skills, setSkills] = useState<string[]>([])
  const [focusTick, setFocusTick] = useState(0)
  const modelSelectRef = useRef<HTMLSelectElement>(null)
  const focusPending = useRef(false)
  const catalogModels = catalogOptions?.find((o) => o.id === 'model')?.options
  const models =
    catalogModels && catalogModels.length > 0
      ? catalogModels
      : (view.configOptions.find((o) => o.id === 'model')?.options ?? [])
  const isModelUnavailable = (model?: string): boolean =>
    !!model && models.length > 0 && !models.some((m) => m.value === model)
  const { scheduleDraft: draft, scheduleRequest: replace } = dock.layout
  const invalidModel = isModelUnavailable(draft?.form.model)

  useEffect(() => {
    if (!draft || !focusPending.current) return
    focusPending.current = false
    modelSelectRef.current?.focus()
  }, [draft, focusTick])

  const { api, id } = dock
  useEffect(() => {
    void api
      .sessionMcp(id)
      .then((rows) => setMounts(rows.filter((r) => !r.disabled).map((r) => r.id)))
      .catch(() => {})
    void api
      .extension({ kind: 'catalog', sessionId: id })
      .then((r) =>
        setSkills((r.skills ?? []).filter((s) => s.enabled && !s.issue).map((s) => s.name))
      )
      .catch(() => {})
  }, [api, id])

  const begin = (row?: Schedule): void =>
    dock.patch({
      scheduleDraft: { ...newDraft(row), expanded: isModelUnavailable(row?.model) }
    })
  const reselectModel = (row: Schedule): void => {
    dock.patch({ scheduleDraft: { ...newDraft(row), expanded: true } })
    focusPending.current = true
    setFocusTick((n) => n + 1)
  }

  if (!draft)
    return (
      <ScheduleList
        {...{ zh, state, busy, begin, run, onActivate, isModelUnavailable, reselectModel }}
      />
    )
  const { form, key, instance, freq, time, day, expanded } = draft
  // Keep drafts in this session's dock, including while switching tabs or conversations.
  const update = (patch: Partial<ScheduleDraft>): void =>
    dock.patch((old) => ({
      scheduleDraft: old.scheduleDraft ? { ...old.scheduleDraft, ...patch } : undefined
    }))
  const change = (value: Partial<ScheduleInput>): void => update({ form: { ...form, ...value } })
  const cancel = (): void => dock.patch({ scheduleDraft: undefined, scheduleRequest: undefined })
  const [h, m] = time.split(':').map(Number)
  const cron =
    freq === 'once'
      ? undefined
      : freq === 'cron'
        ? form.cron
        : [m, h, '*', '*', freq === 'weekly' ? day : '*'].join(' ')
  const { name, prompt, enabled, catchUp, model, mode, skills: selected, mcp } = form
  const rule: ScheduleInput = {
    name,
    prompt,
    enabled,
    catchUp,
    model,
    mode,
    skills: selected,
    mcp,
    cron,
    once: freq === 'once' ? form.once : undefined
  }
  const submit = async (): Promise<void> => {
    if (busy || !upcoming(rule)) return
    const result = await run({ kind: 'save', value: rule, id: key })
    if (result && !result.cancelled)
      dock.patch((old) => (old.scheduleDraft === draft ? { scheduleDraft: undefined } : {}))
  }
  return (
    <>
      <ScheduleEditor
        key={instance}
        {...{
          form,
          rule,
          editing: !!key,
          busy,
          zh,
          freq,
          day,
          time,
          localTime,
          change,
          models,
          skills,
          mounts,
          submit,
          invalidModel,
          modelSelectRef,
          cancel
        }}
        expanded={expanded || invalidModel}
        choose={(freq) => update({ freq })}
        setTime={(time) => update({ time })}
        setDay={(day) => update({ day })}
        expand={(expanded) => update({ expanded })}
      />
      {replace && (
        <ConfirmDialog
          title={zh ? '替换当前任务草稿？' : 'Replace the current draft?'}
          message={
            zh
              ? '将用这条消息新建任务，表单里未保存的修改会丢失。'
              : 'This starts a new task and discards unsaved form edits.'
          }
          cancelLabel={zh ? '取消' : 'Cancel'}
          confirmLabel={zh ? '替换草稿' : 'Replace draft'}
          onCancel={() => dock.patch({ scheduleRequest: undefined })}
          onConfirm={() =>
            dock.patch({ scheduleDraft: newDraft(undefined, replace), scheduleRequest: undefined })
          }
        />
      )}
    </>
  )
}
