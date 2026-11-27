import { spawn as nodeSpawn } from 'node:child_process'
import type { AgyCliCommand, AgyCliResult } from '../../shared/agy-cli-data'

/**
 * Runs agy's read-only slash commands: `agy -p "/<cmd>" --output-format json`. Per agy's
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
const TTL: Record<AgyCliCommand, number> = {
  usage: 60_000,
  credits: 60_000,
  config: 600_000,
  permissions: 600_000,
  hooks: 600_000,
  skills: 600_000
}
const CHANGELOG_TTL = 600_000
/** agy prints this (then a login URL, then waits 60 s) when it has no credential. */
const LOGIN_PROMPT = /Authentication required/i

interface RawRun {
  out: string
  code: number | null
  timedOut?: boolean
  loggedOut?: boolean
}

export class AgyCli {
  private readonly spawnFn: SpawnFn
  private readonly now: () => number
  private readonly cache = new Map<AgyCliCommand, AgyCliResult>()
  private readonly inflight = new Map<AgyCliCommand, Promise<AgyCliResult>>()
  private changelogCache: { text: string; at: number } | null = null
  private active = 0
  private readonly waiting: (() => void)[] = []

  constructor(
    private readonly o: { agyPath: string; cwd: string; spawn?: SpawnFn; now?: () => number }
  ) {
    this.spawnFn = o.spawn ?? (nodeSpawn as unknown as SpawnFn)
    this.now = o.now ?? Date.now
  }

  run(cmd: AgyCliCommand, opts: { force?: boolean } = {}): Promise<AgyCliResult> {
    const hit = this.cache.get(cmd)
    if (!opts.force && hit && this.now() - hit.fetchedAt < TTL[cmd]) return Promise.resolve(hit)
    // A call for a command already running shares that run, forced or not.
    const running = this.inflight.get(cmd)
    if (running) return running
    const p = this.slot(() => this.exec(['-p', `/${cmd}`, '--output-format', 'json']))
      .then((raw) => {
        const result = this.interpret(cmd, raw)
        if (result.ok) this.cache.set(cmd, result)
        return result
      })
      .finally(() => this.inflight.delete(cmd))
    this.inflight.set(cmd, p)
    return p
  }

  /** Forget cached answers (e.g. after a logout they no longer describe agy's state). */
  clearCache(): void {
    this.cache.clear()
  }

  async changelog(): Promise<string> {
    const c = this.changelogCache
    if (c && this.now() - c.at < CHANGELOG_TTL) return c.text
    const raw = await this.slot(() => this.exec(['changelog']))
    if (raw.code === 0) this.changelogCache = { text: raw.out, at: this.now() }
    return raw.out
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

  private exec(args: string[]): Promise<RawRun> {
    return new Promise((resolve) => {
      let out = ''
      let done = false
      const finish = (r: RawRun): void => {
        if (done) return
        done = true
        clearTimeout(timer)
        resolve(r)
      }
      const child = this.spawnFn(this.o.agyPath, args, { cwd: this.o.cwd, windowsHide: true })
      const timer = setTimeout(() => {
        finish({ out, code: null, timedOut: true })
        child.kill()
      }, TIMEOUT_MS)
      child.stdout?.on('data', (d) => {
        out += d.toString()
        if (LOGIN_PROMPT.test(out)) {
          // Not logged in: agy would wait for a login. Never hand its URL on as data.
          finish({ out: '', code: null, loggedOut: true })
          child.kill()
        }
      })
      // The login prompt may come on either stream; reading stderr also drains it.
      let err = ''
      child.stderr?.on('data', (d) => {
        err += d.toString()
        if (LOGIN_PROMPT.test(err)) {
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
