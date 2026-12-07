import type { SkillEntry } from '../../../shared/extensions'
import type { SkillRow } from './ExtensionActions'
import { folderName } from '../../../shared/paths'
export const groups = {
  project: ['当前项目', 'Current project'],
  personal: ['个人技能', 'Personal skills'],
  shared: ['共享技能', 'Shared skills'],
  plugin: ['来自插件', 'From plugins'],
  builtin: ['官方内置', 'Built-in'],
  cli: ['由 agy 发现', 'Reported by agy'],
  internal: ['系统内部', 'System helpers']
} as const
type Group = keyof typeof groups
const summaries: Record<string, string> = {
  'agy-customizations': '配置技能、规则、插件、挂钩和 MCP 服务。',
  'antigravity-guide': '查询 Antigravity 的用法、命令与快捷键。',
  automation: '创建一次性或定期执行的后台任务。',
  conversations: '查询、整理和管理本地会话。',
  generative_ui: '在对话里展示交互图表、演示和 HTML 小组件。',
  document_deliverables: '创建并检查 Word、Excel、PowerPoint 和 PDF 文件。',
  'mcp-app-development': '开发、打包和调试带有交互界面的 MCP 应用。',
  'migrate-agent-settings': '从其他编程助手迁移技能、规则、子智能体和 MCP 配置。',
  'migrate-workflows': '将旧版工作流转换为技能并归档原文件。',
  'permissioned-github': '处理 GitHub 操作中的环境限制与授权请求。',
  plugin: '创建、安装和管理插件及其提供的能力。',
  'run-workflow': '使用 Python 脚本编排分阶段或并行的多智能体任务。',
  swarm: '组织多个智能体并行工作，通过共享看板协调进度。',
  swarm_monitor: '检查协作是否停滞，并提醒能排除阻碍的成员。',
  swarm_narrator: '根据看板消息汇总进度，更新协作概览。',
  swarm_pane: '维护协作目标、分工和截图时间线。',
  'ui-plugin-navigation': '在对话中提供相关插件面板的快捷入口。'
}
export function skillGroup(row: SkillRow): Group {
  const r = row.record
  if (r?.shared) return 'shared'
  if (row.builtin && r?.slashInvocable === false && row.name !== 'conversations') return 'internal'
  return r?.scope ?? (row.builtin ? 'builtin' : 'cli')
}
export function skillSummary(s: SkillRow): string {
  if (s.builtin && Object.hasOwn(summaries, s.name)) return summaries[s.name]
  // Many manifests include long routing instructions after their one-line explanation.
  return s.description.match(/^.{8,110}?[。！？](?=\s|$)/u)?.[0] ?? s.description
}
export function folderId(s: SkillRow): string {
  return folderName((s.path ?? '').replace(/[\\/]SKILL\.md$/i, ''))
}

export function skillDraft(skill: SkillEntry, native: boolean, zh: boolean): string {
  if (native) return '/' + skill.name + ' '
  const id = folderId(skill)
  if (skill.scope === 'builtin' && id)
    return zh
      ? '请使用内置技能 ' +
          skill.name +
          '（skill_builtin，目录 ' +
          id +
          '），先读取它的说明，再完成以下任务：'
      : 'Use built-in skill ' +
          skill.name +
          ' (skill_builtin, id ' +
          id +
          '). Read its instructions first. Task: '
  return zh
    ? '请使用技能 ' + skill.name + '（' + skill.path + '）完成以下任务：'
    : 'Use the ' + skill.name + ' skill (' + skill.path + ') for this task: '
}
