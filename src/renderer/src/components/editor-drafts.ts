import type { EditorFile } from '../../../shared/dev-workspace'
export type Draft = EditorFile & { value: string; auto: boolean; saving?: boolean; error?: string }
export const drafts = new Map<string, Draft>()
export const draftKey = (id: string, path: string): string => id + '\n' + path.toLowerCase()
export function closeDraft(id: string, path: string, zh: boolean): boolean {
  const key = draftKey(id, path),
    row = drafts.get(key)
  if (row?.saving) return false
  if (
    row &&
    row.value !== row.text &&
    !window.confirm(zh ? '放弃尚未保存的修改？' : 'Discard unsaved changes?')
  )
    return false
  drafts.delete(key)
  return true
}
