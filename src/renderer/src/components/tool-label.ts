import { folderName } from '../../../shared/paths'
import type { ToolItem, ToolKind } from '../../../shared/types'
import type { MessageKey } from '../i18n'
import type { IconName } from './Icon'

export const KIND_ICON: Record<ToolKind, IconName> = {
  read: 'file',
  edit: 'pencil',
  delete: 'trash',
  move: 'move',
  search: 'search',
  execute: 'terminal',
  think: 'thought',
  fetch: 'globe',
  switch_mode: 'shield',
  other: 'tool'
}

// agy's own titles for file tools are "File /C:/long/path"; show "Read hello.txt" instead.
const FILE_VERB: Partial<Record<ToolKind, MessageKey>> = {
  read: 'readFile',
  edit: 'editFile',
  delete: 'deleteFile',
  move: 'moveFile'
}

export function toolLineLabel(
  item: ToolItem,
  t: (key: MessageKey, vars?: Record<string, string | number>) => string,
  lang: 'en' | 'zh'
): string {
  const verb = FILE_VERB[item.kind]
  const path = item.paths[0]
  const fileLine = verb && path ? t(verb, { file: folderName(path) }) : ''
  const skill = item.kind === 'read' && path?.match(/(?:^|[\\/])([^\\/]+)[\\/]SKILL\.md$/i)?.[1]
  return skill
    ? (lang === 'zh' ? '读取技能 · ' : 'Read skill · ') + skill
    : item.summary || fileLine || item.title || item.name
}
