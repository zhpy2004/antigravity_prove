import type { AgyApi, HostBroadcast } from '../../../shared/ipc-contract'
import type { SkillEntry } from '../../../shared/extensions'
import type { ManagedServer } from '../../../shared/managed-mcp'
import type { PluginInfo } from '../../../shared/plugin-api'
import { pick, readLocal, saveLocal } from './native'
import type { SkillInfo, AgyPluginInfo } from '../../../shared/agy-cli-data'

export function createExtensions(
  broadcast: (event: HostBroadcast) => void,
  inventory: SkillInfo[]
): Pick<
  AgyApi,
  | 'extension'
  | 'inspectMcp'
  | 'managedMcp'
  | 'changeMcp'
  | 'sessionMcp'
  | 'setSessionMcp'
  | 'sessionFeatures'
  | 'setSessionFeature'
  | 'pluginList'
  | 'setPluginEnabled'
  | 'mcpApp'
  | 'widgetPreview'
> {
  const skills = readLocal<SkillEntry[]>('skills', [
    ...inventory.map((s) => ({
      key: 'cli-' + s.name,
      name: s.name,
      description: s.description,
      path: s.path ?? 'skills/' + s.name + '/SKILL.md',
      scope: s.builtin ? ('builtin' as const) : ('personal' as const),
      enabled: true,
      modelInvocable: s.modelInvocable
    })),
    ...[
      'conversations',
      'generative_ui',
      'document_deliverables',
      'swarm_monitor',
      'swarm_pane',
      'swarm_narrator'
    ]
      .filter((name) => !inventory.some((s) => s.name === name))
      .map((name) => ({
        key: name,
        name,
        description: '会话与工作区内置技能。',
        path: 'builtin/' + name + '/SKILL.md',
        scope: 'builtin' as const,
        enabled: true,
        slashInvocable: !name.startsWith('swarm_')
      })),
    {
      key: 'shared-style',
      name: 'shared-style',
      description: '共用的界面检查要点。',
      path: 'shared/style/SKILL.md',
      scope: 'personal',
      shared: true,
      enabled: true
    },
    {
      key: 'notes-export',
      name: 'notes-export',
      description: '整理看板笔记。',
      path: 'plugins/notes/SKILL.md',
      scope: 'plugin',
      plugin: 'notes',
      enabled: true
    },
    {
      key: 'design-review',
      name: 'design-review',
      description: '逐项走查当前界面的输入、导航与状态反馈。',
      path: '.agents/skills/design-review/SKILL.md',
      scope: 'project',
      enabled: true
    },
    {
      key: 'meeting-notes',
      name: 'meeting-notes',
      description: '将本次设计讨论整理为笔记。',
      path: 'skills/meeting-notes/SKILL.md',
      scope: 'personal',
      enabled: true
    }
  ])
  const docs = readLocal<Record<string, { text: string; revision: string }>>('skill-docs', {})
  const servers = readLocal<ManagedServer[]>('servers', [
    {
      id: 'workspace',
      command: 'demo-workspace',
      args: [],
      env: [],
      transport: 'stdio',
      enabled: true,
      defaultOn: true
    }
  ])
  const plugins = readLocal<PluginInfo[]>('plugins', [
    {
      id: 'notes',
      name: { zh: '项目笔记', en: 'Project notes' },
      description: {
        zh: '为示例会话提供项目笔记。',
        en: 'Project notes for the sample workspace.'
      },
      version: '1.0.0',
      enabled: true
    }
  ])
  const flags = readLocal<Record<string, boolean>>('mounts', {})
  const save = (): void => {
    saveLocal('skills', skills)
    saveLocal('skill-docs', docs)
    saveLocal('servers', servers)
    saveLocal('plugins', plugins)
    saveLocal('mounts', flags)
  }
  const apps = [
    {
      id: 'notes-panel',
      title: '项目笔记',
      tool: 'notes',
      server: 'workspace',
      surface: 'aux_pane' as const
    },
    {
      id: 'notes-full',
      title: '项目看板',
      tool: 'board',
      server: 'workspace',
      surface: 'global' as const
    }
  ]
  return {
    async extension(a) {
      if (a.kind === 'reload') return { reload: 'reloaded' }
      if (a.kind === 'create' || a.kind === 'importSkill') {
        if (
          a.kind === 'importSkill' &&
          !(await pick('导入示例技能', ['interaction-review / SKILL.md']))
        )
          return { cancelled: true }
        const text =
          a.kind === 'create'
            ? a.text
            : '---\nname: interaction-review\ndescription: 检查交互反馈\n---\n逐项核对输入、导航和反馈。'
        const name = /^name:\s*(.+)$/m.exec(text)?.[1]?.trim() || '新技能'
        const key = crypto.randomUUID()
        skills.push({
          name,
          key,
          scope: a.scope,
          description: /^description:\s*(.+)$/m.exec(text)?.[1] || '本地示例技能',
          enabled: true,
          path: 'skills/' + name + '/SKILL.md'
        })
        docs[key] = { text, revision: crypto.randomUUID() }
      } else if (a.kind === 'plugin') {
        if (a.op === 'validate') return { summary: a.target || '项目笔记' }
        if (a.op === 'import' && !(await pick('导入示例插件', ['project-notes'])))
          return { cancelled: true }
        const target = a.target || 'project-notes'
        const native = readLocal<AgyPluginInfo[]>('cli-plugins', [
          { name: 'workspace-tools', enabled: true, version: '1.0', description: '示例项目工具' }
        ])
        const item = native.find((p) => p.name === target)
        if (item && a.op === 'uninstall') native.splice(native.indexOf(item), 1)
        else if (item) item.enabled = a.op !== 'disable'
        else
          native.push({ name: target, description: '本地演示插件', version: '1.0', enabled: true })
        saveLocal('cli-plugins', native)
        broadcast({ type: 'plugins' })
      } else if ('key' in a) {
        const s = skills.find((s) => s.key === a.key)
        if (a.kind === 'read') {
          const detail = docs[a.key] ?? {
            text: '# ' + (s?.name ?? a.key) + '\n\n' + (s?.description ?? '内置技能说明。'),
            revision: 'initial'
          }
          return { detail: { ...detail, files: ['SKILL.md'] } }
        }
        if (!s) throw Error('技能不存在')
        if (a.kind === 'toggle') s.enabled = !s.enabled
        if (a.kind === 'remove') skills.splice(skills.indexOf(s), 1)
        if (a.kind === 'edit') {
          if ((docs[a.key]?.revision ?? 'initial') !== a.revision) throw Error('文件已更新')
          docs[a.key] = { text: a.text, revision: crypto.randomUUID() }
          s.description = /^description:\s*(.+)$/m.exec(a.text)?.[1] ?? s.description
        }
      }
      save()
      return { skills: structuredClone(skills) }
    },
    async managedMcp() {
      return structuredClone(servers)
    },
    async changeMcp(a) {
      const id = a.kind === 'save' ? a.draft.id : a.id
      const old = servers.find((s) => s.id === id)
      if (a.kind === 'save') {
        if (old && !a.editing) throw Error('MCP_EXISTS')
        if (old) Object.assign(old, a.draft)
        else servers.push({ ...a.draft, enabled: true })
      } else if (old) {
        if (a.kind === 'enable') old.enabled = a.on
        else servers.splice(servers.indexOf(old), 1)
      }
      save()
      broadcast({ type: 'mcp' })
      return 'saved'
    },
    async sessionMcp(id) {
      return servers.map((s) => {
        const on = s.enabled && (flags[id + ':' + s.id] ?? s.defaultOn)
        return {
          id: s.id,
          on,
          state: on ? 'submitted' : 'off',
          connection: on ? 'connected' : 'disconnected',
          disabled: !s.enabled
        }
      })
    },
    async setSessionMcp(id, key, on) {
      flags[id + ':' + key] = on
      save()
      broadcast({ type: 'mcp' })
      return 'reloaded'
    },
    async inspectMcp(a) {
      if (a.kind === 'forget') return { text: '已清除示例授权' }
      if (a.kind === 'resource' || a.kind === 'prompt')
        return {
          text:
            a.kind === 'resource'
              ? '项目状态：界面走查中。'
              : '请按输入、导航和状态反馈三个方面检查界面。'
        }
      return {
        inventory: {
          tools: [{ name: 'read_notes', description: '读取示例笔记' }],
          resources: [{ name: '设计笔记', uri: 'notes://design', ref: 'design' }],
          prompts: [{ name: 'review_ui', arguments: [{ name: 'section' }] }],
          templates: [],
          version: '1.0',
          checkedAt: Date.now()
        }
      }
    },
    async pluginList() {
      return structuredClone(plugins)
    },
    async setPluginEnabled(id, on) {
      const p = plugins.find((p) => p.id === id)
      if (p) p.enabled = on
      save()
      broadcast({ type: 'plugins' })
    },
    async sessionFeatures(id) {
      return plugins
        .filter((p) => p.enabled)
        .map((p) => ({
          key: p.id + '.notes',
          pluginId: p.id,
          featureId: 'notes',
          label: p.name,
          on: flags[id + ':' + p.id + '.notes'] ?? true
        }))
    },
    async setSessionFeature(id, key, on) {
      flags[id + ':' + key] = on
      save()
      broadcast({ type: 'plugins' })
      return 'reloaded'
    },
    async widgetPreview() {
      return 'agy-widget://preview/prototype'
    },
    async mcpApp(id, a) {
      if (a.kind === 'list') {
        const mounted = servers.some(
          (s) => s.id === 'workspace' && s.enabled && (flags[id + ':workspace'] ?? s.defaultOn)
        )
        return {
          entries: mounted ? apps : [],
          cards: mounted ? [{ id: 'notes-inline', tool: 'notes', server: 'workspace' }] : []
        }
      }
      if (a.kind === 'launch' || a.kind === 'open')
        return {
          view: {
            id: a.id,
            url: 'agy-widget://preview/prototype',
            input: {},
            result: { content: [] },
            border: false
          }
        }
      if (a.kind === 'context') return { context: '项目笔记 · 已选内容' }
      if (a.kind === 'message') return { conversationId: id }
      if (a.kind === 'sync') return { update: { revision: 1, input: {}, result: { content: [] } } }
      return { result: { content: [{ type: 'text', text: '本地项目笔记' }] } }
    }
  }
}
