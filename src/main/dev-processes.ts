import { randomUUID } from 'node:crypto'
import { stripVTControlCharacters } from 'node:util'
import { spawn, type IPty } from 'node-pty'
import type { DevProfile, TerminalInfo, ShellName } from '../shared/dev-workspace'
import { launchCommand, localAddress, shellPaths, workspaceFolder } from './dev-profiles'

interface Entry {
  info: TerminalInfo
  pty?: IPty
  pending: string
  timer?: ReturnType<typeof setTimeout>
  command?: string
}
export const tailSize = 192 * 1024
export class DevProcesses {
  private entries = new Map<string, Entry>()
  constructor(
    private cwd: string,
    private changed: () => void,
    private output: (id: string, seq: number, data: string) => void,
    private ready: (url: string, auto: boolean) => void
  ) {}
  list(): TerminalInfo[] {
    return [...this.entries.values()].map((x) => ({ ...x.info }))
  }
  get(id: string): Entry {
    const item = this.entries.get(id)
    if (!item) throw Error('DEV_MISSING')
    return item
  }
  open(shell: ShellName): string {
    if (!Object.hasOwn(shellPaths(), shell) || !shellPaths()[shell]) throw Error('DEV_SHELL')
    return this.create({ title: shell, shell })
  }
  start(profile: DevProfile, command?: string): string {
    if (this.list().some((t) => t.profile?.name === profile.name && t.code === undefined))
      throw Error('DEV_RUNNING')
    return this.create({ profile, title: profile.name }, command)
  }
  private create(
    attributes: Pick<TerminalInfo, 'title' | 'shell' | 'profile'>,
    command?: string
  ): string {
    if (this.entries.size >= 12) throw Error('DEV_LIMIT')
    const id = randomUUID()
    const entry: Entry = { info: { id, ...attributes, seq: 0, output: '' }, pending: '', command }
    this.entries.set(id, entry)
    try {
      this.launch(entry)
    } catch (e) {
      this.entries.delete(id)
      throw e
    }
    return id
  }
  private launch(entry: Entry): void {
    const t = entry.info
    const [file, args] = t.shell
      ? [
          shellPaths()[t.shell]!,
          t.shell === 'PowerShell' ? ['-NoLogo'] : t.shell === 'CMD' ? ['/d'] : ['--login', '-i']
        ]
      : entry.command
        ? [shellPaths().CMD!, ['/d', '/s', '/c', entry.command]]
        : launchCommand(t.profile!)
    const cwd = workspaceFolder(this.cwd, t.profile?.cwd ?? '.')
    const env = Object.fromEntries(
      Object.entries(process.env).filter(
        (p): p is [string, string] =>
          p[1] !== undefined &&
          !/^(ELECTRON_|AGY_HOST_|AGYHOST_|NODE_OPTIONS$|NODE_CHANNEL_FD$)/i.test(p[0])
      )
    )
    let p: IPty
    try {
      p = spawn(file, args, {
        name: 'xterm-256color',
        useConptyDll: true,
        cols: 100,
        rows: 25,
        cwd,
        env: {
          ...env,
          ...t.profile?.env,
          ...(t.profile?.port ? { PORT: String(t.profile.port) } : {}),
          TERM: 'xterm-256color',
          CHERE_INVOKING: '1'
        }
      })
    } catch {
      throw Error('DEV_SHELL')
    }
    entry.pty = p
    t.started = Date.now()
    t.ended = undefined
    t.code = undefined
    t.url = undefined
    t.output = ''
    t.seq++
    const flush = (): void => {
      clearTimeout(entry.timer)
      entry.timer = undefined
      if (!entry.pending || entry.pty !== p) return
      const data = entry.pending
      entry.pending = ''
      t.output = (t.output + data).slice(-tailSize)
      this.output(t.id, ++t.seq, data)
      const url = localAddress(stripVTControlCharacters(t.output.slice(-2048)))
      if (url && url !== t.url && !t.profile?.url) {
        t.url = url
        this.changed()
        if (t.profile) this.ready(url, t.profile.autoVerify === true)
      }
    }
    p.onData((data) => {
      if (entry.pty !== p) return
      // ConPTY asks for primary device attributes before a renderer may be attached.
      if (data.includes('\x1b[c')) {
        p.write('\x1b[?1;2c')
        data = data.replaceAll('\x1b[c', '')
      }
      entry.pending = (entry.pending + data).slice(-tailSize)
      entry.timer ??= setTimeout(flush, 24)
    })
    p.onExit(({ exitCode }) => {
      if (entry.pty !== p) return
      flush()
      entry.pty = undefined
      t.ended = Date.now()
      t.code = exitCode
      this.changed()
    })
    if (t.profile?.port || t.profile?.url) {
      const url = t.profile.url ?? 'http://localhost:' + t.profile.port + '/'
      t.url = url
      this.ready(url, t.profile.autoVerify === true)
    }
    this.changed()
  }
  write(id: string, data: string): void {
    const item = this.get(id)
    if (typeof data !== 'string' || data.length > 131072 || !item.pty || !item.info.shell)
      throw Error('DEV_INPUT')
    item.pty.write(data)
  }
  resize(id: string, cols: number, rows: number): void {
    if (
      !Number.isInteger(cols) ||
      !Number.isInteger(rows) ||
      rows < 1 ||
      cols < 2 ||
      rows > 500 ||
      cols > 1000
    )
      throw Error('DEV_INPUT')
    this.get(id).pty?.resize(cols, rows)
  }
  clear(id: string): void {
    const entry = this.get(id)
    entry.pending = ''
    entry.info.output = ''
    entry.info.seq++
    this.changed()
  }
  stop(id: string, remove = false): void {
    const item = this.get(id)
    clearTimeout(item.timer)
    item.timer = undefined
    item.pending = ''
    const p = item.pty
    item.pty = undefined
    if (p) {
      p.kill()
      item.info.ended = Date.now()
      item.info.code = -1
    }
    if (remove) this.entries.delete(id)
    this.changed()
  }
  restart(id: string): void {
    const item = this.get(id)
    this.stop(id)
    this.launch(item)
  }
  dispose(): void {
    for (const id of this.entries.keys()) this.stop(id, true)
  }
}
