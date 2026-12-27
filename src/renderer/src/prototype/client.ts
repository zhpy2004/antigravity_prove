import type { AgyApi, HostBroadcast } from '../../../shared/ipc-contract'
import { mergeSettings, type AppSettings } from '../../../shared/app-settings'
import type {
  AcpSessionUpdate,
  Attachment,
  ConfigOption,
  ForkTurn,
  HostEvent,
  ManagerEvent,
  QueuedPrompt,
  SessionInit,
  SessionSummary
} from '../../../shared/types'
import type { ChangesSummary } from '../../../shared/git-types'
import { createTools } from './tools'
import { changes } from './changes'
import { createExtensions } from './extensions'
import {
  files,
  notice,
  pick,
  readLocal,
  relative,
  root,
  sampleImage,
  saveLocal,
  theme
} from './native'
import permission from '../../../../test/fixtures/permission-write.json'
import type { PermissionView } from '../../../shared/types'
import { parseSkills } from '../../../shared/agy-cli-data'
import usageFixture from '../../../../test/fixtures/agy-cli/usage.json'
import './prototype.css'

interface Conversation {
  row: SessionSummary
  history: ManagerEvent[]
  queue: QueuedPrompt[]
  options: ConfigOption[]
}
export async function createPrototype(base: AgyApi, options: ConfigOption[]): Promise<AgyApi> {
  const delay = (ms: number): Promise<void> =>
    new Promise<void>((resolve) => setTimeout(resolve, ms))
  const freshId = (): string => crypto.randomUUID()
  let settings = readLocal<AppSettings>('settings', {
    ...(await base.getSettings()),
    lang: 'zh',
    theme: 'dark'
  })
  theme(settings.theme)
  let signedIn = readLocal('signedIn', true)
  const listeners = new Set<(e: ManagerEvent) => void>()
  const hosts = new Set<(e: HostBroadcast) => void>()
  const broadcast = (e: HostBroadcast): void => hosts.forEach((fn) => fn(e))
  const sessions = readLocal<Record<string, Conversation>>('sessions', {})
  const persist = (): void => saveLocal('sessions', sessions)
  const running = new Map<string, number>()
  const opened = new Set<string>()
  function makeSession(title: string, cwd = root, id: string = freshId()): Conversation {
    const row = {
      sessionId: id,
      title,
      cwd,
      source: 'app' as const,
      inProject: true,
      updatedAt: new Date().toISOString()
    }
    return (sessions[id] = { row, history: [], queue: [], options: structuredClone(options) })
  }
  function event(e: ManagerEvent): void {
    if (e.type !== 'queue') sessions[e.sessionId].history.push(e)
    listeners.forEach((fn) => fn(e))
    persist()
  }
  const host = (sessionId: string, value: HostEvent): void =>
    event({ sessionId, type: 'host', event: value })
  const update = (sessionId: string, value: AcpSessionUpdate): void =>
    event({ sessionId, type: 'update', update: value })
  const showQueue = (id: string): void =>
    event({ sessionId: id, type: 'queue', items: [...sessions[id].queue] })
  const steps = ['读取项目文件', '核对输入框与工具面板', '整理讨论记录']
  const continuePrompt = '继续检查工具面板'
  const plan = (completed: number): HostEvent => ({
    kind: 'plan',
    steps: steps.map((content, index) => ({
      content,
      status: index < completed ? 'completed' : index === completed ? 'in_progress' : 'pending'
    }))
  })
  const commands = [
    ...(settings.lastCommands ?? []),
    { name: 'review', description: '检查当前项目的改动' }
  ]
  settings.lastCommands = [...new Map(commands.map((c) => [c.name, c])).values()]
  function initial(id: string): SessionInit {
    return {
      sessionId: id,
      configOptions: structuredClone(sessions[id].options),
      tierName: 'Antigravity Starter Quota'
    }
  }
  function basics(id: string): void {
    update(id, {
      sessionUpdate: 'available_commands_update',
      availableCommands: settings.lastCommands
    })
    update(id, { sessionUpdate: 'usage_update', used: 18240, size: 128000 })
  }
  function tool(id: string): void {
    update(id, {
      sessionUpdate: 'tool_call',
      toolCallId: freshId(),
      name: 'Read',
      kind: 'read',
      status: 'completed',
      title: '读取 src/parser.ts',
      locations: [{ path: 'src/parser.ts', line: 1 }],
      content: [{ type: 'text', text: files['src/parser.ts'] }]
    })
  }
  if (!Object.keys(sessions).length) {
    for (const [index, title] of ['工作区交互走查', '欢迎页设计笔记', '输入解析器测试'].entries()) {
      const id = makeSession(title).row.sessionId
      if (index === 2) sessions[id].row.inProject = false
      sessions[id].row.updatedAt = new Date(Date.now() - (index + 1) * 360000).toISOString()
      host(id, {
        kind: 'turn_start',
        text: index ? title : '梳理这个项目，看看有哪些界面需要走查。'
      })
      basics(id)
      if (index === 0)
        update(id, {
          sessionUpdate: 'agent_thought_chunk',
          content: { type: 'text', text: '先核对现有布局，再逐个检查可以操作的控件。' }
        })
      tool(id)
      host(id, plan(index === 0 ? 1 : steps.length))
      update(id, {
        sessionUpdate: 'agent_message_chunk',
        content: {
          type: 'text',
          text: '可以从 [项目说明](README.md)、[输入解析器](src/parser.ts#L2) 和 [设计笔记](docs/notes.md) 开始。工作区工具里有计划、差异、终端和并行协作。'
        }
      })
      if (index === 0) {
        host(id, {
          kind: 'permission',
          requestKey: 'demo-edit',
          params: { ...(structuredClone(permission) as PermissionView), sessionId: id }
        })
        host(id, {
          kind: 'ask',
          askId: 'demo-review',
          questions: [
            {
              question: '先看哪一个部分？',
              options: [{ label: '消息输入' }, { label: '工作区工具' }, { label: '设置' }]
            }
          ]
        })
      }
      host(id, { kind: 'turn_end', result: { stopReason: 'end_turn' } })
    }
    const earlier = makeSession('上一轮布局记录')
    earlier.row.archivedAt = Date.now() - 86400000
    host(earlier.row.sessionId, { kind: 'turn_start', text: '记录上一次界面走查。' })
    update(earlier.row.sessionId, {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: '已归档，可通过侧栏恢复这条会话。' }
    })
    host(earlier.row.sessionId, { kind: 'turn_end', result: { stopReason: 'end_turn' } })
  }
  // Install once for both new and existing previews, preserving edited or archived examples.
  const readingId = 'prototype-reading-history'
  if (!sessions[readingId] && !readLocal('reading-example-added', false)) {
    const example = makeSession('长会话阅读示例', root, readingId)
    const turns = [
      [
        '先看哪个页面？',
        '从欢迎页开始。用量卡展示近期活动，输入框用来发起本次走查。\n\n进入会话后，可以回到这里核对最初的目标。'
      ],
      [
        '输入时需要关注什么？',
        '先输入一段草稿，再打开模型菜单。切换设计稿时，草稿、选区和菜单都应留在原处。'
      ],
      [
        '任务运行到哪一步了？',
        '进度卡将已完成、进行中和待办分开。收起进度卡后，标题仍然显示当前步骤。\n\n任务结束时，这个位置显示本轮结果。'
      ],
      [
        '能看一下文件里的改动吗？',
        '在右侧「改动」里选择文件，进入差异视图。较长的差异可以按文件阅读，文件名在顶部标明当前所在位置。'
      ],
      [
        '工具标签开多了怎么办？',
        '把鼠标放在标签栏上，滚动查看被挤出视口的标签。选中的工具可以继续保留原来的内容。'
      ],
      [
        '设置页需要检查哪些状态？',
        '打开通用设置，逐项核对语言、模型和外观。在长表单里向下阅读时，关注当前设置属于哪个分组。'
      ],
      [
        '图片预览继续用哪一版？',
        '直接查看原图。移动鼠标时图像尺寸保持稳定，按 Esc 可以关闭文件预览。'
      ],
      [
        '怎么回看前面的讨论？',
        '向上滚动阅读历史消息，或用会话左侧的轮次导航定位问题。\n\n看完后，点回到底部继续对话。'
      ]
    ]
    for (const [prompt, reply] of turns) {
      example.history.push(
        { type: 'host', sessionId: readingId, event: { kind: 'turn_start', text: prompt } },
        {
          type: 'update',
          sessionId: readingId,
          update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: reply } }
        },
        {
          type: 'host',
          sessionId: readingId,
          event: { kind: 'turn_end', result: { stopReason: 'end_turn' } }
        }
      )
    }
    persist()
    saveLocal('reading-example-added', true)
  }
  // A browser refresh interrupts a simulated running turn, just as closing the host would.
  for (const [id, s] of Object.entries(sessions)) {
    const last = s.history
      .filter((e) => e.type === 'host' && ['turn_start', 'turn_end'].includes(e.event.kind))
      .at(-1)
    if (last?.type === 'host' && last.event.kind === 'turn_start')
      host(id, { kind: 'turn_end', result: { stopReason: 'cancelled' } })
  }
  const repo = {
    kind: 'repo' as const,
    root,
    commonDir: root + '\\.git',
    branch: 'design/current-ui',
    head: '78a5f09'
  }
  const branches = { defaultBranch: 'main', local: ['main', repo.branch], remote: ['origin/main'] }
  const compares = new Map<string, string>()
  const summary = (id: string): ChangesSummary => ({
    repo,
    base: {
      branch: compares.get(id) ?? 'main',
      ref: 'main',
      mergeBase: 'c3a91bc',
      ahead: 1,
      behind: 0,
      unknown: false,
      isDefault: !compares.has(id)
    },
    ...changes({ scope: 'all' }, compares.get(id) === repo.branch)
  })
  const pr = {
    number: 24,
    url: 'https://example.invalid/pull/24',
    branch: repo.branch,
    state: 'OPEN' as const
  }
  const timers = new Set<string>()
  const agent = async (): ReturnType<AgyApi['agentInfo']> => {
    const data = await base.agentInfo()
    return { info: signedIn ? { ...data.info!, canLoadSession: true } : null, loggedOut: !signedIn }
  }
  const login = async (): Promise<void> => {
    broadcast({ type: 'login', state: 'waiting' })
    await delay(350)
    signedIn = true
    saveLocal('signedIn', true)
    broadcast({ type: 'agent', ...(await agent()) })
    broadcast({ type: 'login', state: 'done' })
  }
  function nextQueued(id: string): void {
    const next = sessions[id].queue.shift()
    showQueue(id)
    if (next) start(id, next.text, next.attachments)
  }
  function start(id: string, text: string, attachments?: Attachment[]): void {
    const s = sessions[id]
    if (!s.row.fork && !s.history.some((e) => e.type === 'host' && e.event.kind === 'turn_start'))
      s.row.title = text.slice(0, 42)
    s.row.updatedAt = new Date().toISOString()
    host(id, { kind: 'turn_start', text, attachments })
    basics(id)
    broadcast({ type: 'sessions' })
    // Leave time to compare each phase when replaying the recap's example action.
    const stepDelay = text === continuePrompt ? 6000 : 600
    function advance(completed: number): void {
      host(id, plan(completed))
      if (completed < steps.length) {
        running.set(
          id,
          window.setTimeout(() => advance(completed + 1), stepDelay)
        )
      } else {
        tool(id)
        update(id, {
          sessionUpdate: 'agent_message_chunk',
          content: {
            type: 'text',
            text:
              '已收到「' +
              text.slice(0, 90) +
              '」。这是本地原型的示例回复。可打开 [设计笔记](docs/notes.md) 或 [输入解析器](src/parser.ts) 继续走查。' +
              (/代码|\bcode\b/i.test(text)
                ? '\n\n```ts\n' + files['src/parser.ts'].trimEnd() + '\n```'
                : '')
          }
        })
        host(id, {
          kind: 'wrapup',
          recap: '本轮示例走查已完成。',
          actions: [{ label: '继续检查', prompt: continuePrompt }]
        })
        host(id, { kind: 'turn_end', result: { stopReason: 'end_turn' } })
        running.delete(id)
        nextQueued(id)
      }
    }
    advance(0)
  }
  function cancel(id: string): void {
    if (!running.has(id)) return
    clearTimeout(running.get(id))
    running.delete(id)
    host(id, { kind: 'turn_end', result: { stopReason: 'cancelled' } })
  }
  const cliSkills = await base.agyCli('skills')
  const inventory = cliSkills.ok ? parseSkills(cliSkills.text, cliSkills.data) : []
  const api: AgyApi = {
    ...base,
    getSettings: async () => settings,
    async updateSettings(patch) {
      settings = mergeSettings(settings, patch)
      theme(settings.theme)
      saveLocal('settings', settings)
      broadcast({ type: 'settings', settings })
      return settings
    },
    onHost(fn) {
      hosts.add(fn)
      return () => {
        hosts.delete(fn)
      }
    },
    onEvent(fn) {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    listSessions: async () =>
      Object.values(sessions)
        .map((s) => structuredClone(s.row))
        .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '')),
    async newSession(cwd, features) {
      const s = makeSession('', cwd)
      opened.add(s.row.sessionId)
      persist()
      broadcast({ type: 'sessions' })
      for (const [key, on] of Object.entries(features ?? {}))
        await api.setSessionFeature(s.row.sessionId, key, on)
      return initial(s.row.sessionId)
    },
    async forkSession(parent, turn, title) {
      const source = sessions[parent]
      const turns: ForkTurn[] = []
      let current: ForkTurn | undefined
      for (const e of source.history) {
        if (e.type === 'host') {
          if (e.event.kind === 'fork_history') turns.push(...e.event.turns)
          if (e.event.kind === 'turn_start') current = { user: e.event.text, assistant: '' }
          if (e.event.kind === 'turn_end' && current) {
            turns.push(current)
            current = undefined
          }
        } else if (
          e.type === 'update' &&
          current &&
          e.update.sessionUpdate === 'agent_message_chunk'
        ) {
          const text = (e.update.content as { text?: string })?.text
          if (text) current.assistant += text
        }
        if (turn !== null && turns.length >= turn) break
      }
      const targetTurn = turn ?? turns.length
      if (!turns[targetTurn - 1]?.assistant) throw Error('FORK_TURN')
      const cwd = source.row.cwd ?? root
      const child = makeSession(title, cwd)
      const id = child.row.sessionId
      child.row.fork = { parent, turn: targetTurn }
      opened.add(id)
      host(id, {
        kind: 'fork_history',
        fork: child.row.fork,
        title,
        turns: turns.slice(0, targetTurn)
      })
      basics(id)
      broadcast({ type: 'sessions' })
      return { init: initial(id), cwd }
    },
    async setAdditionalDirectories() {
      return 'reloaded'
    },
    async loadSession(id, cwd) {
      opened.add(id)
      if (!sessions[id]) makeSession('工作区任务', cwd, id)
      for (const e of sessions[id].history) listeners.forEach((fn) => fn(e))
      return initial(id)
    },
    async resumeSession(id, cwd) {
      opened.add(id)
      if (!sessions[id]) makeSession('工作区任务', cwd, id)
      return initial(id)
    },
    async sessionSnapshot() {
      return null
    },
    async send(id, text, attachments) {
      if (running.has(id)) {
        sessions[id].queue.push({
          sessionId: id,
          id: freshId(),
          text,
          attachments,
          createdAt: Date.now()
        })
        showQueue(id)
        return 'queued'
      }
      start(id, text, attachments)
      return 'sent'
    },
    async cancel(id) {
      cancel(id)
      nextQueued(id)
    },
    async sendNow(id, key) {
      const s = sessions[id]
      const idx = s.queue.findIndex((q) => q.id === key)
      if (idx < 0) return
      const [next] = s.queue.splice(idx, 1)
      cancel(id)
      showQueue(id)
      start(id, next.text, next.attachments)
    },
    async queueList(id) {
      return [...(sessions[id]?.queue ?? [])]
    },
    async queueOp(action) {
      for (const [id, s] of Object.entries(sessions)) {
        const idx = s.queue.findIndex((q) => q.id === action.id)
        if (idx < 0) continue
        if (action.kind === 'edit') s.queue[idx].text = action.text
        else {
          const [item] = s.queue.splice(idx, 1)
          if (action.kind === 'move') s.queue.splice(action.toIndex, 0, item)
        }
        showQueue(id)
        break
      }
    },
    async resolvePermission(id, key, choice) {
      host(id, {
        kind: 'permission_resolved',
        requestKey: key,
        resolution: choice === 'allow' ? 'allowed' : choice === 'deny' ? 'denied' : 'cancelled'
      })
    },
    async answerAsk(id, key, answers) {
      host(id, { kind: 'ask_resolved', askId: key, answers })
    },
    async setConfig(id, key, value) {
      const o = sessions[id].options.find((o) => o.id === key)
      if (o) o.currentValue = value
      update(id, {
        sessionUpdate: 'config_option_update',
        configOptions: structuredClone(sessions[id].options)
      })
      return sessions[id].options
    },
    async changeConversation(id, labels) {
      sessions[id].row.labels = labels
      persist()
      broadcast({ type: 'sessions' })
      return labels
    },
    async archiveSession(id, confirmation) {
      if (running.has(id)) return { ok: false, reason: 'running' }
      if (sessions[id].row.worktree && !confirmation?.force)
        return { ok: false, reason: 'dirty', files: 1, fingerprint: 'demo-change' }
      sessions[id].row.archivedAt = Date.now()
      persist()
      broadcast({ type: 'sessions' })
      return { ok: true }
    },
    async unarchiveSession(id) {
      delete sessions[id].row.archivedAt
      persist()
      broadcast({ type: 'sessions' })
    },
    pickFolder: () => pick('选择示例项目', [root, 'D:\\design-lab']),
    async pickFiles() {
      const file = await pick('选择项目文件', [
        ...Object.keys(files),
        'docs',
        'assets/activity.png',
        'docs/brief.pdf'
      ])
      return file ? [file] : []
    },
    async searchFiles(_cwd, query) {
      return Object.keys(files).filter((f) => f.toLowerCase().includes(query.toLowerCase()))
    },
    async previewPathInfo(_id, path) {
      return { kind: relative(path) === 'docs' ? 'directory' : 'file', path }
    },
    async previewFile(_id, path) {
      const key = relative(path)
      if (key === 'docs')
        return {
          kind: 'directory',
          path: 'docs',
          parent: null,
          entries: [
            { kind: 'file', path: 'docs/notes.md' },
            { kind: 'file', path: 'docs/brief.pdf' }
          ]
        }
      if (key.endsWith('.png')) return { kind: 'image', url: sampleImage('项目活动') }
      if (key.endsWith('.pdf')) return { kind: 'pdf', data: samplePdf() }
      return {
        kind: key.endsWith('.md') ? 'markdown' : 'text',
        text: files[key] ?? '示例文件 · ' + key
      }
    },
    async openExternal(url) {
      notice('外部链接 · ' + url)
    },
    async explorePath(_id, path) {
      notice('文件位置 · ' + path)
    },
    async revealPath(path) {
      notice('文件位置 · ' + path)
    },
    async openPath(path) {
      notice('打开文件 · ' + path)
    },
    async repoInfo() {
      return { repo, defaultBranch: 'main', branches }
    },
    async gitBranches() {
      return branches
    },
    async gitChanges(id) {
      return summary(id)
    },
    async gitSetCompare(id, branch) {
      if (branch) compares.set(id, branch)
      else compares.delete(id)
    },
    async gitDiff(id, _cwd, request) {
      return {
        ...summary(id),
        ...changes(request, compares.get(id) === repo.branch),
        commits: [{ sha: '78a5f09', subject: '规范输入文本', author: 'Demo', at: Date.now() }]
      }
    },
    async gitPr() {
      return {
        gh: { installed: true, authed: true, github: { owner: 'demo', repo: 'desktop' } },
        branch: repo.branch,
        pr,
        pushed: true,
        dirty: true
      }
    },
    async openCompare() {
      notice('已打开示例 PR 比较')
      return 'opened'
    },
    async createWorktree({ folder, requestId }) {
      const id = requestId ?? freshId()
      timers.add(id)
      for (const step of ['check', 'add', 'checkout', 'done'] as const) {
        await delay(110)
        if (!timers.has(id)) throw Error('已取消')
        broadcast({ type: 'worktree', id, step, state: step === 'done' ? 'done' : 'running' })
      }
      timers.delete(id)
      return { id, cwd: folder + '\\.worktrees\\demo-' + id.slice(0, 5) }
    },
    async cancelWorktree(id) {
      timers.delete(id)
    },
    async attachWorktreeSession(_worktree, id) {
      sessions[id].row.worktree = 'ready'
      sessions[id].row.originFolder = root
      sessions[id].row.branch = 'design/worktree'
      persist()
      broadcast({ type: 'sessions' })
    },
    async restartAgent() {
      for (const id of running.keys()) cancel(id)
      notice('示例代理已重新连接')
    },
    agentInfo: agent,
    loginWithGoogle: login,
    authenticate: login,
    async agyCli(command, force) {
      if (!signedIn && (command === 'usage' || command === 'credits'))
        return { ok: false, command, reason: 'logged-out', text: '', fetchedAt: Date.now() }
      if (command === 'usage') {
        const data = structuredClone(usageFixture.command.data)
        for (const group of data.groups)
          for (const bucket of group.buckets) {
            bucket.remaining_fraction = bucket.id.startsWith('gemini') ? 0.72 : 0.89
            bucket.reset_time = new Date(
              Date.now() + (bucket.window === 'weekly' ? 3 * 86400000 : 3 * 3600000)
            ).toISOString()
            if ('description' in bucket) bucket.description = '示例工作区剩余额度'
          }
        return { ok: true, command, data, text: '', fetchedAt: Date.now() }
      }
      if (command === 'plugins')
        return {
          ok: true,
          command,
          data: readLocal('cli-plugins', [
            { name: 'workspace-tools', enabled: true, version: '1.0', description: '示例项目工具' }
          ]),
          text: '',
          fetchedAt: Date.now()
        }
      return base.agyCli(command, force)
    },
    async logout() {
      signedIn = false
      saveLocal('signedIn', false)
      broadcast({ type: 'agent', ...(await agent()) })
    },
    async appInfo() {
      return { appVersion: '1.5.1', agyPath: '演示工作区 / agy' }
    },
    async runtimeCatalog() {
      return { configOptions: structuredClone(options), fetchedAt: Date.now() }
    },
    async refreshRuntimeCatalog() {
      const catalog = { configOptions: structuredClone(options), fetchedAt: Date.now() }
      const usage = await base.agyCli('usage', true)
      return { catalog, usage, ok: usage.ok }
    },
    async refreshAccountQuota(force = true) {
      return api.agyCli('usage', force)
    },
    async setCatalogSurface() {
      return Promise.resolve()
    },
    async agyChangelog() {
      return '当前客户端交互原型 · 1.5.1\n工作区工具、会话整理、技能与 MCP 应用。'
    },
    ...createExtensions(broadcast, inventory),
    ...createTools(
      broadcast,
      () =>
        Object.values(sessions)
          .filter((s) => !s.row.archivedAt)
          .map((s) => {
            const id = s.row.sessionId
            if (!opened.has(id)) {
              opened.add(id)
              broadcast({ type: 'work-open', init: initial(id), cwd: s.row.cwd ?? root })
              for (const e of s.history) listeners.forEach((fn) => fn(e))
            }
            return { id, title: s.row.title || '新建会话', running: running.has(id) }
          }),
      (text) => {
        const s = makeSession(text)
        opened.add(s.row.sessionId)
        broadcast({ type: 'work-open', init: initial(s.row.sessionId), cwd: root })
        start(s.row.sessionId, text)
        return s.row.sessionId
      },
      (id, text) => api.send(id, text)
    )
  }
  return api
}
// Small, valid PDF fixture for the real page renderer.
function samplePdf(): Uint8Array {
  const stream = 'BT /F1 22 Tf 50 720 Td (Workspace design notes) Tj ET'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 590 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream'
  ]
  let pdf = '%PDF-1.4\n'
  const offsets = [0]
  objects.forEach((body, i) => {
    offsets.push(pdf.length)
    pdf += i + 1 + ' 0 obj\n' + body + '\nendobj\n'
  })
  const start = pdf.length
  pdf +=
    'xref\n0 6\n0000000000 65535 f \n' +
    offsets
      .slice(1)
      .map((n) => String(n).padStart(10, '0') + ' 00000 n \n')
      .join('') +
    'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' +
    start +
    '\n%%EOF'
  return new TextEncoder().encode(pdf)
}
