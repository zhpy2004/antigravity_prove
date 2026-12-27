import { lstat, open } from 'node:fs/promises'
import { join } from 'node:path'
import { spawn as nodeSpawn } from 'node:child_process'
import { stripVTControlCharacters } from 'node:util'
import { maskText } from '../mcp-mask'
import type { AgyCliCommand, AgyCliResult, McpInfo, AgyPluginInfo } from '../../shared/agy-cli-data'

/**
 * Lists MCP servers and plugins directly. Other read-only commands use `agy -p "/<cmd>" --output-format json`. Per agy's
 * changelog these answer "without starting an agent turn, spending quota". Each takes ~8 s
 * (measured 2026-11-27), so results are cached and at most 4 run at once.
 *
 * Arguments always go as an array (never through a shell): under Git Bash a leading "/" gets
 * rewritten into a Windows path and agy then sends it to the model as a prompt.
 */

interface Proc {
  stdout: { on(ev: 'data', cb: (d: Buffer | string) => void): unknown } | null
  stderr?: { on(ev: 'data', cb: (d: Buffer | string) => void): unknown } | null
  once(ev: 'close', cb: (code: number | null) => void): unknown
  once(ev: 'error', cb: (e: Error) => void): unknown
  kill(): boolean
}
type SpawnFn = (cmd: string, args: string[], opts: { cwd: string; windowsHide: boolean }) => Proc

const MAX_PARALLEL = 4
const TIMEOUT_MS = 30_000
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024
const TTL: Record<AgyCliCommand, number> = {
  usage: 60_000,
  credits: 60_000,
  config: 600_000,
  permissions: 600_000,
  hooks: 600_000,
  skills: 600_000,
  mcp: 60_000,
  plugins: 60_000
}
const CHANGELOG_TTL = 600_000
/** agy prints this (then a login URL, then waits 60 s) when it has no credential. */
const LOGIN_PROMPT =
  /^[ \t]*(?:(?:Error:|\[auth\])[ \t]+)?Authentication required(?:\.|[ \t]+Please visit|:|$)/im

interface RawRun {
  out: string
  code: number | null
  timedOut?: boolean
  loggedOut?: boolean
}

export class AgyCli {
  private readonly spawnFn: SpawnFn
  private readonly now: () => number
  private agyPath: string
  private readonly cache = new Map<AgyCliCommand, AgyCliResult>()
  private readonly inflight = new Map<AgyCliCommand, Promise<AgyCliResult>>()
  private readonly pendingForce = new Map<AgyCliCommand, Promise<AgyCliResult>>()
  private changelogCache: { text: string; at: number } | null = null
  private changelogInflight: Promise<string> | null = null
  private generation = 0
  private active = 0
  private readonly waiting: (() => void)[] = []

  constructor(
    private readonly o: { agyPath: string; cwd: string; spawn?: SpawnFn; now?: () => number }
  ) {
    this.agyPath = o.agyPath
    this.spawnFn = o.spawn ?? (nodeSpawn as unknown as SpawnFn)
    this.now = o.now ?? Date.now
  }

  /** Switch the agy Core executable path after a reload. */
  setAgyPath(agyPath: string): void {
    this.agyPath = agyPath
  }

  run(cmd: AgyCliCommand, opts: { force?: boolean } = {}): Promise<AgyCliResult> {
    const hit = this.cache.get(cmd)
    if (!opts.force && hit && this.now() - hit.fetchedAt < TTL[cmd]) return Promise.resolve(hit)
    const running = this.inflight.get(cmd)
    if (!opts.force) {
      if (running) return running
      return this.startRun(cmd, this.generation)
    }
    if (!running) return this.startRun(cmd, this.generation)
    // Forced refresh never reuses an older in-flight run started before this trigger.
    const existingForce = this.pendingForce.get(cmd)
    if (existingForce) return existingForce
    const gen = this.generation
    const next: Promise<AgyCliResult> = running
      .catch(() => undefined)
      .then((): Promise<AgyCliResult> | AgyCliResult => {
        if (this.pendingForce.get(cmd) === next) this.pendingForce.delete(cmd)
        if (gen !== this.generation) {
          return {
            ok: false,
            command: cmd,
            reason: 'failed',
            text: '',
            fetchedAt: this.now()
          }
        }
        return this.startRun(cmd, gen)
      })
    this.pendingForce.set(cmd, next)
    return next
  }

  private startRun(cmd: AgyCliCommand, gen: number): Promise<AgyCliResult> {
    const args =
      cmd === 'mcp'
        ? ['mcp', 'list']
        : cmd === 'plugins'
          ? ['plugin', 'list', '--json']
          : ['-p', '/' + cmd, '--output-format', 'json']
    const p = this.slot(() => this.exec(args))
      .then((raw) => {
        const result = this.interpret(cmd, raw)
        if (gen === this.generation && result.ok) this.cache.set(cmd, result)
        return result
      })
      .finally(() => {
        if (this.inflight.get(cmd) === p) this.inflight.delete(cmd)
      })
    this.inflight.set(cmd, p)
    return p
  }

  /** Forget cached answers (e.g. after a logout or reload they no longer describe agy's state). */
  clearCache(): void {
    this.generation++
    this.cache.clear()
    this.inflight.clear()
    this.pendingForce.clear()
    this.changelogCache = null
    this.changelogInflight = null
  }

  changelog(): Promise<string> {
    const c = this.changelogCache
    if (c && this.now() - c.at < CHANGELOG_TTL) return Promise.resolve(c.text)
    if (this.changelogInflight) return this.changelogInflight
    const gen = this.generation
    const p = this.slot(() => this.exec(['changelog'], this.o.cwd, { detectLogin: false }))
      .then((raw) => {
        if (raw.code !== 0 || raw.timedOut) return ''
        const text = maskText(stripVTControlCharacters(raw.out))
        if (gen === this.generation) {
          this.changelogCache = { text, at: this.now() }
        }
        return text
      })
      .finally(() => {
        if (this.changelogInflight === p) this.changelogInflight = null
      })
    this.changelogInflight = p
    return p
  }

  /** Starts fn now when a slot is free (synchronously), else when one frees up. */
  private slot<T>(fn: () => Promise<T>): Promise<T> {
    const go = (): Promise<T> => {
      this.active++
      return fn().finally(() => {
        this.active--
        this.waiting.shift()?.()
      })
    }
    if (this.active < MAX_PARALLEL) return go()
    return new Promise<T>((resolve, reject) =>
      this.waiting.push(() => void go().then(resolve, reject))
    )
  }

  /** Project inventory must neither reuse nor populate the application-wide cache. */
  async workspaceMcpNames(cwd: string): Promise<string[]> {
    const raw = await this.slot(() => this.exec(['mcp', 'list'], cwd))
    const list = this.interpret('mcp', raw)
    if (!list.ok || !Array.isArray(list.data)) throw new Error('MCP_LIST')
    return [...list.data.map((s) => s.name), ...(await workspaceConfigNames(cwd))]
  }

  private exec(
    args: string[],
    cwd = this.o.cwd,
    { detectLogin = true }: { detectLogin?: boolean } = {}
  ): Promise<RawRun> {
    return new Promise((resolve) => {
      let out = ''
      let done = false
      const finish = (r: RawRun): void => {
        if (done) return
        done = true
        clearTimeout(timer)
        resolve(r)
      }
      const child = this.spawnFn(this.agyPath, args, { cwd, windowsHide: true })
      const timer = setTimeout(() => {
        finish({ out, code: null, timedOut: true })
        child.kill()
      }, TIMEOUT_MS)
      let outBytes = 0
      child.stdout?.on('data', (d) => {
        if (outBytes < MAX_OUTPUT_BYTES) {
          const chunk = typeof d === 'string' ? Buffer.from(d) : d
          const take = Math.min(chunk.byteLength, MAX_OUTPUT_BYTES - outBytes)
          out += chunk.subarray(0, take).toString('utf8')
          outBytes += take
        }
        if (detectLogin && LOGIN_PROMPT.test(stripVTControlCharacters(out))) {
          // Not logged in: agy would wait for a login. Never hand its URL on as data.
          finish({ out: '', code: null, loggedOut: true })
          child.kill()
        }
      })
      // The login prompt may come on either stream; reading stderr also drains it.
      let err = ''
      let errBytes = 0
      child.stderr?.on('data', (d) => {
        if (errBytes < MAX_OUTPUT_BYTES) {
          const chunk = typeof d === 'string' ? Buffer.from(d) : d
          const take = Math.min(chunk.byteLength, MAX_OUTPUT_BYTES - errBytes)
          err += chunk.subarray(0, take).toString('utf8')
          errBytes += take
        }
        if (detectLogin && LOGIN_PROMPT.test(stripVTControlCharacters(err))) {
          finish({ out: '', code: null, loggedOut: true })
          child.kill()
        }
      })
      child.once('close', (code) => finish({ out, code }))
      child.once('error', () => finish({ out, code: -1 }))
    })
  }

  private interpret(command: AgyCliCommand, raw: RawRun): AgyCliResult {
    const fetchedAt = this.now()
    const fail = (
      reason: Extract<AgyCliResult, { ok: false }>['reason'],
      text: string
    ): AgyCliResult => ({
      ok: false,
      command,
      reason,
      text,
      fetchedAt
    })
    if (command === 'mcp' || command === 'plugins') {
      // Even a partial or failed listing may contain credentials in commands or URLs.
      if (raw.timedOut) return fail('timeout', '')
      if (raw.code !== 0 || raw.loggedOut) return fail('failed', '')
      const data = command === 'mcp' ? parseMcpList(raw.out) : parsePluginList(raw.out)
      return data ? { ok: true, command, data, text: '', fetchedAt } : fail('unparsed', '')
    }
    if (raw.loggedOut) return fail('logged-out', 'Authentication required')
    if (raw.timedOut) return fail('timeout', raw.out.trim())
    if (raw.code === 2) return fail('no-account-quota', raw.out.trim())
    // agy prints one JSON line, maybe after warnings; also accept JSON spread over lines:
    // try each tail of the output that starts with a "{" line, last one first.
    const lines = raw.out.split(/\r?\n/)
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!lines[i].trim().startsWith('{')) continue
      let obj: unknown
      try {
        obj = JSON.parse(lines.slice(i).join('\n'))
      } catch {
        continue
      }
      if (typeof obj !== 'object' || obj === null) continue
      const o = obj as Record<string, unknown>
      if (typeof o.command === 'object' && o.command !== null) {
        const data = (o.command as Record<string, unknown>).data
        return { ok: true, command, data, text: String(o.response ?? ''), fetchedAt }
      }
      if (o.status === 'ERROR') return fail('failed', String(o.error ?? ''))
    }
    return fail(raw.code === 0 ? 'unparsed' : 'failed', raw.out.trim())
  }
}

// agy 1.5.25 can report an empty list even with a workspace declaration. Read only
// the server keys for collision checks. Never forward project commands, URLs or credentials.
async function workspaceConfigNames(cwd: string): Promise<string[]> {
  const dir = join(cwd, '.agents')
  const file = join(dir, 'mcp_config.json')
  const limit = 1024 * 1024
  try {
    const parent = await lstat(dir)
    if (!parent.isDirectory() || parent.isSymbolicLink()) throw new Error()
    const meta = await lstat(file)
    if (!meta.isFile() || meta.isSymbolicLink() || meta.size > limit) throw new Error()
    const handle = await open(file, 'r')
    try {
      const bytes = Buffer.alloc(meta.size + 1)
      const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0)
      if (bytesRead !== meta.size) throw new Error()
      const data = JSON.parse(bytes.toString('utf8', 0, bytesRead).replace(/^\uFEFF/, ''))
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error()
      if (!Object.hasOwn(data, 'mcpServers') && !Object.keys(data).length) return []
      const servers = data.mcpServers
      if (!servers || typeof servers !== 'object' || Array.isArray(servers)) throw new Error()
      return Object.keys(servers)
    } finally {
      await handle.close()
    }
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []
    // JSON parse errors can contain fragments of the user's configuration.
    // eslint-disable-next-line preserve-caught-error -- never propagate raw workspace data
    throw new Error('MCP_LIST')
  }
}

export function parseMcpList(text: string): McpInfo[] | null {
  if (text.trim() === 'No MCP servers configured.') return []
  const [header, ...rows] = text.trim().split(/\r?\n/)
  if (!/^NAME\s+TYPE\s+STATUS\s+COMMAND\/URL$/.test(header) || !rows.length) return null
  const result: McpInfo[] = []
  for (const row of rows) {
    const match = /^(\S+)\s+(stdio|http|sse)\s+(enabled|disabled)(?:\s|$)/.exec(row)
    if (!match) return null
    result.push({ name: match[1], type: match[2], enabled: match[3] === 'enabled' })
  }
  return result
}

export function parsePluginList(text: string): AgyPluginInfo[] | null {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return null
  }
  if (!Array.isArray(data)) return null
  const result: AgyPluginInfo[] = []
  for (const item of data) {
    if (
      !item ||
      typeof item.name !== 'string' ||
      !item.name.trim() ||
      typeof item.enabled !== 'boolean'
    )
      return null
    const rawStatus =
      typeof item.status === 'string'
        ? maskText(stripVTControlCharacters(item.status)).slice(0, 64)
        : ''
    const needsReview =
      item.needsReview === true ||
      item.needs_review === true ||
      item.reviewRequired === true ||
      item.review_required === true ||
      item.hooksReviewRequired === true ||
      /^needs[\s_-]*review$/i.test(rawStatus.trim())
    result.push({
      name: item.name,
      enabled: item.enabled,
      ...(typeof item.source === 'string' && { source: item.source }),
      ...Object.fromEntries(
        ['skills', 'mcpServers', 'hooks', 'agents', 'rules'].flatMap((key) => {
          const items = item[key]
          return Array.isArray(items)
            ? [
                [
                  key,
                  items
                    .filter(
                      (x) => typeof x === 'string' && /^[\p{L}\p{M}\p{N}_.-]{1,128}$/u.test(x)
                    )
                    .slice(0, 200)
                ]
              ]
            : []
        })
      ),
      ...(typeof item.version === 'string' && { version: item.version }),
      ...(typeof item.description === 'string' && { description: item.description }),
      ...(needsReview && { needsReview: true })
    })
  }
  return result
}
