import { useCallback, useEffect, useState } from 'react'
import type { AgyApi } from '../../../shared/ipc-contract'
import { drafts, draftKey, closeDraft, type Draft } from './editor-drafts'
import { useI18n } from '../i18n'
export function TextEditor({
  api,
  id,
  path,
  onPreview
}: {
  api: AgyApi
  id: string
  path: string
  onPreview: () => void
}): React.JSX.Element {
  const zh = useI18n().lang === 'zh'
  const key = draftKey(id, path)
  const [draft, update] = useState<Draft | undefined>(() => drafts.get(key))
  const [problem, setProblem] = useState('')
  const load = useCallback(async (): Promise<void> => {
    try {
      const file = (await api.dev(id, { kind: 'readFile', path })).file
      if (!file) throw Error()
      const entry = { ...file, value: file.text, auto: drafts.get(key)?.auto ?? false }
      drafts.set(key, entry)
      update(entry)
      setProblem('')
    } catch {
      setProblem(zh ? '文件不可编辑或已移动' : 'File unavailable or read-only')
    }
  }, [api, id, path, key, zh])
  useEffect(() => {
    let alive = true
    queueMicrotask(() => {
      if (alive && !drafts.has(key)) void load()
    })
    return () => {
      alive = false
    }
  }, [key, load])
  const save = useCallback(async (): Promise<void> => {
    const row = drafts.get(key)
    if (!row || row.saving || row.value === row.text) return
    const next = { ...row, saving: true, error: undefined }
    drafts.set(key, next)
    update(next)
    try {
      const file = (
        await api.dev(id, { kind: 'saveFile', path, revision: row.revision, text: row.value })
      ).file
      if (!file) throw Error()
      const latest = drafts.get(key) ?? next
      drafts.set(key, {
        ...latest,
        revision: file.revision,
        text: row.value,
        saving: false,
        error: undefined
      })
    } catch (e) {
      const conflict = String(e).includes('DEV_CONFLICT')
      const error = conflict
        ? zh
          ? '磁盘文件已更改，草稿已保留。'
          : 'File changed on disk. Draft kept.'
        : zh
          ? '保存失败，草稿已保留。'
          : 'Save failed. Draft kept.'
      drafts.set(key, { ...(drafts.get(key) ?? next), saving: false, error })
    }
    update(drafts.get(key))
    window.dispatchEvent(new Event('agy:file-saved'))
  }, [api, id, path, key, zh])
  useEffect(() => {
    const sync = (): void => update(drafts.get(key))
    window.addEventListener('agy:file-saved', sync)
    return () => window.removeEventListener('agy:file-saved', sync)
  }, [key])
  useEffect(() => {
    if (!draft?.auto || draft.saving || draft.error || draft.text === draft.value) return
    const timer = setTimeout(() => void save(), 700)
    return () => {
      clearTimeout(timer)
      if (drafts.get(key) === draft) void save()
    }
  }, [draft, save, key])
  const change = (patch: Partial<Draft>): void => {
    const current = drafts.get(key)
    if (!current) return
    const next = { ...current, ...patch }
    drafts.set(key, next)
    update(next)
  }
  return (
    <>
      <div className="dev-line editor-actions">
        {draft && (
          <>
            <button
              disabled={draft.saving || draft.value === draft.text}
              onClick={() => void save()}
            >
              {draft.saving ? (zh ? '保存中…' : 'Saving…') : zh ? '保存' : 'Save'}
              {draft.value !== draft.text ? ' *' : ''}
            </button>
            <label>
              <input
                type="checkbox"
                checked={draft.auto}
                onChange={(e) => change({ auto: e.target.checked })}
              />
              {zh ? '自动保存' : 'Auto save'}
            </label>
            <button
              disabled={draft.saving}
              onClick={() => {
                if (
                  draft.text === draft.value ||
                  window.confirm(zh ? '放弃修改并重新加载？' : 'Discard edits and reload?')
                )
                  void load()
              }}
            >
              {zh ? '重新加载' : 'Reload'}
            </button>
          </>
        )}
        <button
          onClick={() => {
            if (closeDraft(id, path, zh)) onPreview()
          }}
        >
          {zh ? '预览' : 'Preview'}
        </button>
      </div>
      {(problem || draft?.error) && (
        <div role="alert" className="tools-error">
          {problem || draft?.error}
        </div>
      )}
      {draft && (
        <textarea
          className="tools-editor"
          aria-label={zh ? '编辑文件' : 'Edit file'}
          spellCheck={false}
          value={draft.value}
          onChange={(e) => change({ value: e.target.value })}
          onKeyDown={(e) => {
            if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 's') {
              e.preventDefault()
              void save()
            }
          }}
        />
      )}
    </>
  )
}
