import type { AgyApi, HostBroadcast } from '../../../shared/ipc-contract'
import type { DevSnapshot, PageInfo } from '../../../shared/dev-workspace'
import type { WorkState } from '../../../shared/work'
import { files, relative, sampleImage, root, readLocal, saveLocal } from './native'
import samplePage from './sample-page.html?raw'

export function createTools(
  notify: (e: HostBroadcast) => void,
  list: () => WorkState['sessions'],
  spawn: (text: string) => string,
  message: (id: string, text: string) => Promise<unknown>
): Pick<AgyApi, 'work' | 'dev'> {
  const workspaces = new Map<string, WorkState>()
  const tools = new Map<string, DevSnapshot>()
  const commands = new Map<string, string>()
  const history = new Map<string, { urls: string[]; pos: number }>()
  const revisions = new Map<string, string>()
  Object.assign(files, readLocal('files', {}))
  const emptyPage = (): PageInfo => ({
    url: '',
    title: '应用预览',
    loading: false,
    back: false,
    forward: false,
    logs: [],
    autoVerify: false
  })
  const uid = (): string => crypto.randomUUID()
  const pageStates = new Map<string, PageInfo>()
  const browserFrame = (): HTMLIFrameElement | null =>
    document.querySelector<HTMLIFrameElement>('.dev-page iframe')
  window.addEventListener('message', (e) => {
    const frame = browserFrame()
    if (!frame || e.source !== frame.contentWindow || e.data?.prototype !== 'element') return
    const sessionId = frame.dataset.session!
    const page = tools.get(sessionId)?.page
    if (!page?.picking) return
    page.picking = false
    if (typeof e.data.text === 'string' && e.data.text)
      notify({ type: 'dev', event: 'element', sessionId, text: e.data.text })
    notify({ type: 'dev', event: 'changed', sessionId })
  })
  function workspace(id: string): WorkState {
    let state = workspaces.get(id)
    if (!state) {
      const other = list().find((s) => s.id !== id) ?? list()[0]
      state = {
        sessions: list(),
        runs: other
          ? [
              {
                id: other.id,
                title: other.title,
                prompt: '核对输入控件',
                output: '已核对输入、焦点和发送状态。',
                time: Date.now() - 130000,
                end: Date.now() - 60000,
                status: 'done'
              }
            ]
          : [],
        schedules: readLocal('schedules.' + id, []),
        findings: [],
        swarm: {
          title: '客户端界面走查',
          headline: '输入区与工作区面板',
          phase: '核对中',
          members: [
            { name: '设计', role: '界面', status: '已完成', task: '核对输入状态' },
            { name: '工程', role: '实现', status: '进行中', task: '验证面板操作' }
          ],
          threads: [
            { title: '工具工作区', goal: '打开每个面板并操作一次', tasks: ['文件', '终端', '预览'] }
          ],
          attention: [],
          posts: [{ agent: '设计', text: '输入框的三个状态已记录。' }],
          screenshots: [{ key: 'activity', agent: '设计', caption: '项目活动示例' }]
        },
        pr: {
          repo: 'demo/desktop',
          number: 24,
          title: '工作区界面走查',
          head: 'design/current-ui',
          state: 'OPEN',
          url: 'https://example.invalid/pull/24',
          checks: [
            { name: 'renderer-tests', state: 'SUCCESS' },
            { name: 'ui-review', state: 'PENDING' }
          ],
          comments: [{ id: 1, author: 'reviewer', body: '请核对窄窗口布局。' }],
          merge: false,
          fix: false,
          archive: false
        }
      }
      workspaces.set(id, state)
    }
    state.sessions = list()
    return state
  }
  function browserPage(s: DevSnapshot): void {
    const key = uid()
    const page = emptyPage()
    pageStates.set(key, page)
    history.set(key, { urls: [], pos: -1 })
    s.pages!.push({ id: key, title: page.title, url: '' })
    s.selectedPage = key
    s.page = page
  }
  return {
    async work(id, a) {
      const s = workspace(id)
      const add = (prompt: string, schedule?: string): string => {
        const key = spawn(prompt)
        s.runs.unshift({
          id: key,
          parent: id,
          prompt,
          title: prompt,
          output: '正在处理本地示例…',
          time: Date.now(),
          status: 'running',
          schedule
        })
        setTimeout(() => {
          const r = s.runs.find((r) => r.id === key)
          if (r?.status === 'running') {
            r.status = 'done'
            r.end = Date.now()
            r.output = '本次走查已完成。'
            notify({ type: 'work-change', sessionId: id })
          }
        }, 2000)
        return key
      }
      switch (a.kind) {
        case 'list':
          if (a.screenshot && s.swarm)
            return { ...structuredClone(s), swarm: { ...s.swarm, image: sampleImage('界面走查') } }
          break
        case 'spawn':
          a.prompts.forEach((p) => add(p))
          break
        case 'message':
          await message(a.id, a.text)
          s.swarm?.posts.push({ agent: '你', text: a.text })
          break
        case 'stop': {
          const r = s.runs.find((r) => r.id === a.id)
          if (r) {
            r.status = 'stopped'
            r.end = Date.now()
          }
          break
        }
        case 'retry': {
          const r = s.runs.find((r) => r.id === a.id)
          if (r) add(r.prompt)
          break
        }
        case 'save': {
          const record = {
            ...a.value,
            id: a.id ?? uid(),
            cwd: root,
            parent: id,
            history: s.schedules.find((t) => t.id === a.id)?.history ?? [],
            next: a.value.once ?? Date.now() + 86400000
          }
          s.schedules = [...s.schedules.filter((t) => t.id !== record.id), record]
          break
        }
        case 'delete':
          s.schedules = s.schedules.filter((t) => t.id !== a.id)
          break
        case 'enable': {
          const t = s.schedules.find((t) => t.id === a.id)
          if (t) t.enabled = a.enabled
          break
        }
        case 'run': {
          const t = s.schedules.find((t) => t.id === a.id)
          if (t)
            t.history.unshift({ time: Date.now(), session: add(t.prompt, t.id), status: 'done' })
          break
        }
        case 'review':
          s.reported = true
          s.reviewId = add('检查当前工作区的改动')
          s.findings = [
            {
              file: 'src/parser.ts',
              line: 2,
              title: '空输入的处理',
              detail: '请确认仅含空格时应返回空字符串。',
              severity: 'low'
            }
          ]
          break
        case 'dismiss':
        case 'fix':
          s.findings.forEach((f, i) => {
            if (a.index === undefined || a.index === i) f.dismissed = true
          })
          if (a.kind === 'fix') add('处理审查意见')
          break
        case 'prAuto':
          if (s.pr) s.pr.fix = a.enabled
          break
        case 'prFix':
          add('处理 PR 检查反馈')
          break
        case 'prArchive':
          if (s.pr) s.pr.archive = a.enabled
          break
        case 'prMerge':
          if (s.pr) s.pr.merge = a.enabled
          break
      }
      if (a.kind !== 'list' && a.kind !== 'pr') saveLocal('schedules.' + id, s.schedules)
      return structuredClone(s)
    },
    async dev(id, a) {
      let s = tools.get(id)
      if (!s) {
        s = {
          terminals: [],
          pages: [],
          shells: ['PowerShell', 'CMD', 'Git Bash'],
          profiles: [
            {
              name: '工作区预览',
              executable: 'npm',
              args: ['run', 'dev'],
              cwd: root,
              port: 5173,
              url: 'http://localhost:5173'
            }
          ]
        }
        browserPage(s)
        tools.set(id, s)
      }
      const changed = (): void => notify({ type: 'dev', sessionId: id, event: 'changed' })
      const term = 'id' in a ? s.terminals.find((t) => t.id === a.id) : undefined
      const page = s.page!
      const prompt = 'PS E:\\antigravity_prove> '
      switch (a.kind) {
        case 'open':
        case 'start':
        case 'custom': {
          const key = uid()
          const title = a.kind === 'open' ? a.shell : a.kind === 'start' ? a.name : a.command
          const service = a.kind !== 'open'
          s.terminals.push({
            id: key,
            title,
            shell: a.kind === 'open' ? a.shell : undefined,
            seq: 0,
            started: Date.now(),
            profile: service ? s.profiles![0] : undefined,
            output: service
              ? '本地示例服务已就绪\r\nhttp://localhost:5173\r\n'
              : '交互原型终端 · 输入 help 查看示例命令\r\n' + prompt,
            url: service ? 'http://localhost:5173' : undefined
          })
          s.selected = key
          changed()
          break
        }
        case 'input': {
          if (!term || term.code !== undefined) break
          let line = commands.get(term.id) ?? '',
            output = ''
          for (const c of a.data) {
            if (c === '\r' || c === '\n') {
              const cmd = line.trim().toLowerCase()
              const result = /^(ls|dir)$/.test(cmd)
                ? Object.keys(files).join('\r\n')
                : cmd === 'pwd'
                  ? root
                  : cmd === 'help'
                    ? 'help · ls · pwd · git status · echo'
                    : cmd === 'git status'
                      ? 'On branch design/current-ui\r\n modified: src/parser.ts'
                      : cmd.startsWith('echo ')
                        ? line.slice(5)
                        : cmd
                          ? '本地原型不执行系统命令。输入 help 查看可用示例。'
                          : ''
              output += '\r\n' + (result ? result + '\r\n' : '') + prompt
              line = ''
            } else if (c === '\x7f' || c === '\b') {
              if (line) {
                line = line.slice(0, -1)
                output += '\b \b'
              }
            } else if (c >= ' ') {
              line += c
              output += c
            }
          }
          commands.set(term.id, line)
          term.output = (term.output + output).slice(-32000)
          term.seq++
          notify({
            type: 'dev',
            event: 'data',
            sessionId: id,
            id: term.id,
            seq: term.seq,
            data: output
          })
          break
        }
        case 'clear':
          if (term) term.output = ''
          break
        case 'stop':
          if (term) {
            term.code = 0
            term.ended = Date.now()
          }
          changed()
          break
        case 'restart':
          if (term) {
            delete term.code
            delete term.ended
            term.output = prompt
            term.started = Date.now()
            s.selected = term.id
          }
          changed()
          break
        case 'close':
          s.terminals = s.terminals.filter((t) => t.id !== a.id)
          s.selected = s.terminals[0]?.id
          changed()
          break
        case 'newPage':
          browserPage(s)
          changed()
          break
        case 'selectPage':
          if (pageStates.has(a.id)) {
            s.selectedPage = a.id
            s.page = pageStates.get(a.id)
          }
          break
        case 'removePage':
        case 'closePage': {
          const key = a.kind === 'removePage' ? a.id : s.selectedPage
          s.pages = s.pages!.filter((p) => p.id !== key)
          if (key) pageStates.delete(key)
          if (!s.pages.length) browserPage(s)
          else if (s.selectedPage === key) {
            s.selectedPage = s.pages[0].id
            s.page = pageStates.get(s.selectedPage)
          }
          changed()
          break
        }
        case 'navigate':
        case 'back':
        case 'forward':
        case 'refresh': {
          const h = history.get(s.selectedPage!)!
          if (a.kind === 'navigate') {
            h.urls.splice(h.pos + 1)
            h.urls.push(a.url)
            h.pos++
          }
          if (a.kind === 'back') h.pos = Math.max(0, h.pos - 1)
          if (a.kind === 'forward') h.pos = Math.min(h.urls.length - 1, h.pos + 1)
          page.url = h.urls[h.pos] ?? ''
          page.title = '项目走查看板'
          page.back = h.pos > 0
          page.forward = h.pos < h.urls.length - 1
          page.logs.push('本地示例页面已载入 · ' + page.url)
          Object.assign(
            s.pages!.find((p) => p.id === s.selectedPage)!,
            { title: page.title, url: page.url }
          )
          changed()
          break
        }
        case 'bounds': {
          const surface = document.querySelector<HTMLElement>('.dev-page')
          if (surface && !surface.firstChild) {
            const frame = document.createElement('iframe')
            frame.dataset.session = id
            frame.title = '本地项目交互预览'
            frame.setAttribute('sandbox', 'allow-scripts')
            frame.onload = () => {
              frame.dataset.ready = 'true'
            }
            frame.srcdoc = samplePage
            frame.style.cssText = 'width:100%;height:100%;border:0;display:block'
            surface.append(frame)
          }
          break
        }
        case 'pick':
          page.picking = !page.picking
          browserFrame()?.contentWindow?.postMessage({ prototype: 'pick', on: page.picking }, '*')
          break
        case 'capture': {
          const frame = browserFrame()
          const target = frame?.contentWindow
          if (!target || !frame) throw Error('DEV_PAGE')
          const screenshot = await new Promise<string>((resolve, reject) => {
            const request = (): void => target.postMessage({ prototype: 'capture' }, '*')
            const receive = (e: MessageEvent): void => {
              if (
                e.source !== target ||
                e.data?.prototype !== 'capture' ||
                typeof e.data.image !== 'string'
              )
                return
              clearTimeout(timer)
              window.removeEventListener('message', receive)
              resolve(e.data.image)
            }
            const timer = setTimeout(() => {
              frame.removeEventListener('load', request)
              window.removeEventListener('message', receive)
              reject(Error('DEV_PAGE'))
            }, 1800)
            window.addEventListener('message', receive)
            if (frame.dataset.ready) request()
            else frame.addEventListener('load', request, { once: true })
          })
          return { ...structuredClone(s), screenshot }
        }
        case 'verify':
          page.report = '示例页面可见 · 标题、内容和视口检查通过'
          break
        case 'autoVerify':
          page.autoVerify = a.enabled
          break
        case 'readFile':
        case 'saveFile': {
          const key = relative(a.path),
            revision = revisions.get(key) ?? '1'
          if (a.kind === 'saveFile') {
            if (revision !== a.revision) throw Error('EDITOR_CONFLICT')
            files[key] = a.text
            revisions.set(key, uid())
            saveLocal('files', files)
          }
          return {
            ...structuredClone(s),
            file: { path: a.path, text: files[key] ?? '', revision: revisions.get(key) ?? '1' }
          }
        }
      }
      return structuredClone(s)
    }
  }
}
