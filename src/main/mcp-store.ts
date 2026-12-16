import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, win32 } from 'node:path'
import type { ManagedServer, McpChange, McpDraft } from '../shared/managed-mcp'
import type { McpServerSpec } from '../shared/types'

interface Storage {
  isEncryptionAvailable(): boolean
  encryptString(text: string): Buffer
  decryptString(data: Buffer): string
}

interface Options {
  path: string
  storage: Storage
  globalNames(cwd?: string): Promise<string[]>
  confirm(server: McpDraft, inspect?: boolean): Promise<boolean>
  executable(path: string): boolean
  env: NodeJS.ProcessEnv
  fallbackEnv?(keys: string[]): Promise<NodeJS.ProcessEnv>
}

function normalized(id: string): string {
  return id
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
}

function lines(a: unknown, max: number): a is string[] {
  return (
    Array.isArray(a) &&
    a.length <= 64 &&
    a.every(
      (v) => typeof v === 'string' && v.length > 0 && v.length <= max && !/[\p{Cc}\p{Cf}]/u.test(v)
    )
  )
}

export function validateDraft(d: McpDraft): McpDraft {
  if (
    !d ||
    typeof d.id !== 'string' ||
    !/^[a-z][a-z0-9_-]{0,31}$/.test(d.id) ||
    normalized(d.id).startsWith('agyhost')
  )
    throw new Error('MCP_ID')
  if (d.transport !== undefined && d.transport !== 'stdio' && d.transport !== 'http')
    throw new Error('MCP_URL')
  const remote = d.transport === 'http'
  if (
    d.disabledTools !== undefined &&
    (!lines(d.disabledTools, 128) || d.disabledTools.some((name) => !/^[\w.-]+$/.test(name)))
  )
    throw new Error('MCP_ARGS')
  if (remote) {
    if (
      !lines([d.command], 2048) ||
      !Array.isArray(d.args) ||
      d.args.length ||
      !Array.isArray(d.env) ||
      !['none', 'bearer', 'oauth'].includes(d.auth ?? 'none') ||
      d.env.length !== (d.auth === 'bearer' ? 1 : 0)
    )
      throw new Error('MCP_URL')
    let url: URL
    try {
      url = new URL(d.command)
    } catch {
      throw new Error('MCP_URL')
    }
    if (
      (url.protocol !== 'https:' &&
        !(
          url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
        )) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      d.command.includes('\\') ||
      d.command !== d.command.trim()
    )
      throw new Error('MCP_URL')
    if (d.clientId !== undefined && (!lines([d.clientId], 256) || d.auth !== 'oauth'))
      throw new Error('MCP_URL')
  }
  if (
    !remote &&
    (!lines([d.command], 1024) ||
      !/^[a-z]:[\\/][^:*?"<>|]+\.exe$/i.test(d.command) ||
      /^(cmd|powershell|pwsh|wscript|cscript|mshta)\.exe$/i.test(win32.basename(d.command)))
  )
    throw new Error('MCP_EXE')
  if (
    !lines(d.args, 4096) ||
    JSON.stringify(d.args).length > 8192 ||
    typeof d.defaultOn !== 'boolean'
  )
    throw new Error('MCP_ARGS')
  if (
    !lines(d.env, 128) ||
    d.env.some(
      (k) =>
        !/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) ||
        /^(?:NODE_OPTIONS|NODE_PATH|ELECTRON_.+|AGY_.*|AGYHOST_.+|PATH|COMSPEC|LD_.+|DYLD_.+)$/i.test(
          k
        )
    ) ||
    new Set(d.env.map((k) => k.toUpperCase())).size !== d.env.length
  )
    throw new Error('MCP_ENV')
  return {
    id: d.id,
    command: remote ? new URL(d.command).href : win32.normalize(d.command),
    ...(remote && {
      transport: 'http' as const,
      auth: d.auth ?? 'none',
      ...(d.clientId && { clientId: d.clientId })
    }),
    ...(d.disabledTools?.length && { disabledTools: [...new Set(d.disabledTools)] }),
    args: [...d.args],
    env: [...d.env],
    defaultOn: d.defaultOn
  }
}

function denyKey(sessionId: string, id: string): string {
  return createHash('sha256')
    .update(JSON.stringify([sessionId, id]))
    .digest('hex')
}

interface MountOptions {
  cwd?: string
  /** Manual additions are strict. Automatic mounts may omit invalid services before ACP. */
  skip?: (id: string, code: string) => void
}

/** A single encrypted snapshot keeps executable approvals and session choices in sync. */
export class McpStore {
  private servers: ManagedServer[] = []
  private sessions = new Map<string, string[]>()
  private payload = ''
  private denied = new Set<string>()
  private unreadable = false
  private changing = false
  private mounting = 0

  constructor(private readonly opts: Options) {
    if (!existsSync(opts.path)) return
    try {
      const { payload, version, denied } = JSON.parse(readFileSync(opts.path, 'utf8'))
      if ((version !== 1 && version !== 2) || typeof payload !== 'string') throw new Error()
      if (version === 2) {
        if (
          !Array.isArray(denied) ||
          !denied.length ||
          !denied.every((key) => typeof key === 'string' && /^[a-f0-9]{64}$/.test(key))
        )
          throw new Error()
        this.denied = new Set(denied)
      }
      this.payload = payload
      const data = JSON.parse(opts.storage.decryptString(Buffer.from(payload, 'base64')))
      const seen = new Set<string>()
      const servers = data.servers.map((s: ManagedServer) => {
        const d = validateDraft(s)
        if (seen.has(normalized(d.id)) || typeof s.enabled !== 'boolean') throw new Error()
        seen.add(normalized(d.id))
        return { ...d, enabled: s.enabled }
      })
      const sessions = new Map<string, string[]>()
      for (const [key, v] of Object.entries(data.sessions)) {
        if (!lines(v, 32)) throw new Error()
        const keep = v.filter((id) => !this.denied.has(denyKey(key, id)))
        if (keep.length) sessions.set(key, keep)
      }
      this.servers = servers
      this.sessions = sessions
    } catch {
      // Do not overwrite unreadable approvals or execute anything from a broken file.
      this.unreadable = true
    }
  }

  list(): ManagedServer[] {
    if (this.unreadable) throw new Error('MCP_STORAGE')
    return structuredClone(this.servers)
  }

  private replaceSnapshot(payload: string, denied = new Set<string>()): void {
    const { path } = this.opts
    const snapshot = denied.size
      ? { version: 2, payload, denied: [...denied] }
      : { version: 1, payload }
    try {
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path + '.tmp', JSON.stringify(snapshot), { encoding: 'utf8', flush: true })
      renameSync(path + '.tmp', path)
    } catch {
      throw new Error('MCP_STORAGE')
    }
    this.payload = payload
    this.denied = denied
  }

  private commit(servers: ManagedServer[], sessions: Map<string, string[]>): void {
    const { storage } = this.opts
    try {
      if (this.unreadable || !storage.isEncryptionAvailable()) throw new Error('MCP_STORAGE')
      const payload = storage
        .encryptString(JSON.stringify({ servers, sessions: Object.fromEntries(sessions) }))
        .toString('base64')
      this.replaceSnapshot(payload)
    } catch {
      throw new Error('MCP_STORAGE')
    }
    this.servers = servers
    this.sessions = sessions
  }

  /** Persist off before scheduling a reload, even when the turn is still running. */
  revoke(sessionId: string, id: string): void {
    const ids = this.sessions.get(sessionId)
    if (!ids?.includes(id)) return
    const keep = ids.filter((other) => other !== id)
    try {
      this.remember(sessionId, keep)
    } catch {
      // Encryption can become unavailable mid-session. Keep the ciphertext intact and
      // persist only a one-way denial. Older clients reject v2. A successful encrypted
      // commit folds all denials into its selections and returns to v1.
      if (!this.payload || this.unreadable) throw new Error('MCP_STORAGE')
      this.replaceSnapshot(this.payload, new Set(this.denied).add(denyKey(sessionId, id)))
      if (keep.length) this.sessions.set(sessionId, keep)
      else this.sessions.delete(sessionId)
    }
  }

  private async names(cwd?: string): Promise<Set<string>> {
    try {
      return new Set((await this.opts.globalNames(cwd)).map(normalized))
    } catch {
      throw new Error('MCP_LIST')
    }
  }

  private check(s: McpDraft, names: Set<string>): void {
    if (names.has(normalized(s.id))) throw new Error('MCP_CONFLICT')
    if (s.transport !== 'http' && !this.opts.executable(s.command)) throw new Error('MCP_EXE')
  }

  private async spec({ id: name, command, args, env }: McpDraft): Promise<McpServerSpec> {
    const missing = env.filter((key) => !this.opts.env[key])
    const fallback =
      missing.length && this.opts.fallbackEnv
        ? await this.opts.fallbackEnv(missing).catch((): NodeJS.ProcessEnv => ({}))
        : undefined
    return {
      name,
      command,
      args: [...args],
      env: env.map((key) => {
        const value = this.opts.env[key] || fallback?.[key]
        if (typeof value !== 'string' || !value) throw new Error('MCP_MISSING_ENV')
        return { name: key, value }
      })
    }
  }

  /** Returns the id to detach, null if no detach is needed, false if cancelled. */
  async change(
    action: McpChange,
    agent?: {
      cwd: string
      valid: () => boolean
      confirm: (operation: string, id: string) => Promise<boolean>
      probe: (server: ManagedServer, spec: McpServerSpec) => Promise<void>
    }
  ): Promise<string | null | false> {
    if (this.changing || this.mounting) throw new Error('MCP_BUSY')
    this.changing = true
    try {
      const servers = this.list()
      const draft = action?.kind === 'save' ? validateDraft(action.draft) : undefined
      const id = action.kind === 'save' ? action.draft.id : action.id
      const index = servers.findIndex((s) => s.id === id)
      const old = servers[index]
      if (agent && !agent.valid()) return false
      if (draft && action.kind === 'save') {
        if (
          action.editing !== !!old ||
          servers.some((s) => s.id !== id && normalized(s.id) === normalized(id))
        )
          throw new Error('MCP_CONFLICT')
        if (!old && servers.length >= 32) throw new Error('MCP_LIMIT')
        // The assistant configures and enables in one commit. Declining the launch
        // must not overwrite an existing configuration or detach any sessions.
        if (agent) {
          this.check(draft, await this.names(agent.cwd))
          if (old && !(await agent.confirm('replaceMcp', id))) return false
          if (!agent.valid() || !(await this.opts.confirm(draft, true)) || !agent.valid())
            return false
          if (draft.auth !== 'oauth') {
            const spec = await this.spec(draft)
            if (!agent.valid()) return false
            await agent.probe({ ...draft, enabled: true }, spec)
          }
        }
        servers[index < 0 ? servers.length : index] = { ...draft, enabled: !!agent }
      } else if (old && action.kind === 'remove') {
        if (agent && !(await agent.confirm('removeMcp', id))) return false
        servers.splice(index, 1)
      } else if (old && action.kind === 'enable' && typeof action.on === 'boolean') {
        if (old.enabled === action.on) return null
        if (action.on) {
          this.check(old, await this.names(agent?.cwd))
          if (agent && !agent.valid()) return false
          if (!(await this.opts.confirm(old, !!agent))) return false
          if (agent && agent.valid() && old.auth !== 'oauth') {
            const spec = await this.spec(old)
            if (!agent.valid()) return false
            await agent.probe({ ...old, enabled: true }, spec)
          }
        } else if (agent && !(await agent.confirm('disableMcp', id))) return false
        servers[index] = { ...old, enabled: action.on }
      } else throw new Error('MCP_ID')
      if (agent && !agent.valid()) return false
      if (this.mounting) throw new Error('MCP_BUSY')
      const sessions = new Map(this.sessions)
      if (old?.enabled) {
        for (const [sid, ids] of sessions) {
          const keep = ids.filter((other) => other !== id)
          if (keep.length) sessions.set(sid, keep)
          else sessions.delete(sid)
        }
      }
      this.commit(servers, sessions)
      return old?.enabled ? id : null
    } finally {
      this.changing = false
    }
  }

  selected(sessionId: string | null): string[] {
    const saved = sessionId === null ? [] : (this.sessions.get(sessionId) ?? [])
    return this.servers
      .filter((s) => s.enabled && (sessionId === null ? s.defaultOn : saved.includes(s.id)))
      .map((s) => s.id)
  }

  remember(sessionId: string, ids: string[]): void {
    const before = this.sessions.get(sessionId) ?? []
    if (before.length === ids.length && ids.every((id) => before.includes(id))) return
    const sessions = new Map(this.sessions)
    if (ids.length) sessions.set(sessionId, [...ids])
    else sessions.delete(sessionId)
    this.commit(this.servers, sessions)
  }

  /** Hold the approval snapshot through the ACP request, including a slow session/new. */
  async mount<T>(
    ids: string[],
    run: (specs: McpServerSpec[]) => Promise<T>,
    options: MountOptions = {}
  ): Promise<T> {
    if (!ids.length) return run([])
    this.mounting++
    try {
      const servers = this.servers.filter((s) => s.enabled && ids.includes(s.id))
      if (servers.length !== ids.length) throw new Error('MCP_ID')
      const names = await this.names(options.cwd).catch(() => null)
      const specs: McpServerSpec[] = []
      for (const server of servers) {
        const { id: name } = server
        try {
          if (!names) throw new Error('MCP_LIST')
          this.check(server, names)
          specs.push(await this.spec(server))
        } catch (e) {
          const code =
            e instanceof Error &&
            ['MCP_MISSING_ENV', 'MCP_CONFLICT', 'MCP_EXE', 'MCP_LIST'].includes(e.message)
              ? e.message
              : 'MCP_EXE'
          if (!options.skip) throw new Error(code, { cause: e })
          options.skip(name, code)
        }
      }
      // ACP failures can echo the command, its arguments or environment values.
      try {
        return await run(specs)
      } catch {
        throw new Error('MCP_MOUNT')
      }
    } finally {
      this.mounting--
    }
  }
}
