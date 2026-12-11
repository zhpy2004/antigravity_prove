import { useLayoutEffect, useRef, useState } from 'react'
import type { QueuedPrompt } from '../../../shared/types'
import type { AgyApi } from '../../../shared/ipc-contract'
import { useI18n } from '../i18n'

export function QueueMessageEdit({
  item,
  api,
  enabled
}: {
  item: QueuedPrompt
  api: AgyApi
  enabled: boolean
}): React.JSX.Element {
  const zh = useI18n().lang === 'zh'
  const [draft, edit] = useState<string | null>(null)
  const [previous, remember] = useState<{ before: string; after: string } | null>(null)
  const [busy, wait] = useState(false)
  const [failed, fail] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const editing = enabled && draft !== null
  const restoreFocus = useRef(false)
  useLayoutEffect(() => {
    if (editing) field.current?.focus()
    else if (restoreFocus.current) trigger.current?.focus({ preventScroll: true })
    restoreFocus.current = editing
  }, [editing])
  const label = zh ? '就地编辑排队消息' : 'Edit queued message in place'
  const valid = !!draft?.trim() || !!item.attachments?.length
  async function commit(value: string, undo = false): Promise<void> {
    if (busy) return
    const before = item.text
    wait(true)
    fail(false)
    try {
      await api.queueOp({ kind: 'edit', id: item.id, text: value })
      remember(undo ? null : { before, after: value })
      edit(null)
      if (undo) trigger.current?.focus({ preventScroll: true })
    } catch {
      fail(true)
    } finally {
      wait(false)
    }
  }
  if (!enabled)
    return (
      <span className="queue-text" title={item.text}>
        {item.text}
      </span>
    )
  return (
    <div className="ux-queue-edit">
      {draft === null ? (
        <>
          <button
            className="queue-text"
            type="button"
            ref={trigger}
            title={label}
            aria-label={label + ' · ' + item.text}
            onClick={() => {
              fail(false)
              edit(item.text)
            }}
          >
            {item.text || (zh ? '添加说明' : 'Add a note')}
          </button>
          {previous && previous.after === item.text && (
            <button
              className="ux-undo"
              type="button"
              disabled={busy}
              onClick={() => void commit(previous.before, true)}
            >
              {zh ? '撤销编辑' : 'Undo edit'}
            </button>
          )}
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (valid && draft !== item.text) void commit(draft)
          }}
        >
          <textarea
            aria-label={label}
            ref={field}
            value={draft}
            rows={2}
            readOnly={busy}
            onChange={(e) => edit(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation()
                if (!e.nativeEvent.isComposing && !busy) {
                  e.preventDefault()
                  fail(false)
                  edit(null)
                }
              }
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) {
                e.preventDefault()
                e.currentTarget.form?.requestSubmit()
              }
            }}
          />
          <div>
            <button className="btn" type="submit" disabled={busy || !valid || draft === item.text}>
              {zh ? '保存' : 'Save'}
            </button>
            <button
              className="btn"
              type="button"
              disabled={busy}
              onClick={() => {
                fail(false)
                edit(null)
              }}
            >
              {zh ? '取消' : 'Cancel'}
            </button>
          </div>
        </form>
      )}
      {failed && (
        <span role="alert">
          {zh ? '修改失败，请重试' : 'Could not update the message. Try again.'}
        </span>
      )}
    </div>
  )
}
