import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { AgyCli } from '../../src/main/agy/agy-cli'
import type { AgyCliCommand } from '../../src/shared/agy-cli-data'

const FX = (name: string) => readFileSync(resolve(__dirname, '../fixtures/agy-cli', name), 'utf8')

/** A stand-in for a spawned agy process that the test drives by hand. */
class FakeProc extends EventEmitter {
  stdout = new EventEmitter()
  stderr = new EventEmitter()
  killed = false
  constructor(
    public cmd: string,
    public args: string[],
    public opts: Record<string, unknown>
  ) {
    super()
  }
  kill(): boolean {
    this.killed = true
    this.emit('close', null)
    return true
  }
  finish(out: string, code = 0): void {
    this.stdout.emit('data', Buffer.from(out))
    this.emit('close', code)
  }
}

let procs: FakeProc[]
let clock: number
const make = (): AgyCli =>
  new AgyCli({
    agyPath: 'C:\\agy.exe',
    cwd: 'C:\\home',
    now: () => clock,
    spawn: ((cmd: string, args: string[], opts: Record<string, unknown>) => {
      const p = new FakeProc(cmd, args, opts)
      procs.push(p)
      return p
    }) as never
  })
const live = () =>
  procs.filter((p) => !p.killed && p.listenerCount('close') > 0 && !p.args.includes('done'))
const flush = () => new Promise((r) => setImmediate(r))

beforeEach(() => {
  procs = []
  clock = 1_000_000
})
afterEach(() => vi.useRealTimers())

test('passes args as an array, never a shell', async () => {
  const cli = make()
  const run = cli.run('usage')
  await flush()
  expect(procs[0].cmd).toBe('C:\\agy.exe')
  expect(procs[0].args).toEqual(['-p', '/usage', '--output-format', 'json'])
  expect(procs[0].opts).toMatchObject({ cwd: 'C:\\home', windowsHide: true })
  expect(procs[0].opts.shell).toBeUndefined()
  procs[0].finish(FX('usage.json'))
  await run
})

test('parses the last JSON line', async () => {
  const cli = make()
  const run = cli.run('usage')
  await flush()
  procs[0].finish('some warning line\n' + FX('usage.json'))
  const r = await run
  expect(r.ok).toBe(true)
  if (!r.ok) return
  expect(r.data).toEqual(JSON.parse(FX('usage.json')).command.data)
  expect(r.text).toMatch(/^Gemini Models\tWeekly Limit Remaining/)
  expect(r.fetchedAt).toBe(clock)
})

test('JSON spread over several lines still parses', async () => {
  const cli = make()
  const run = cli.run('credits')
  await flush()
  procs[0].finish(JSON.stringify(JSON.parse(FX('credits.json')), null, 2))
  expect(await run).toMatchObject({ ok: true, data: { remaining_credits: 0 } })
})

test('caches for 60 s and dedupes in-flight calls', async () => {
  const cli = make()
  const a = cli.run('usage')
  const b = cli.run('usage')
  await flush()
  expect(procs).toHaveLength(1)
  procs[0].finish(FX('usage.json'))
  expect(await a).toBe(await b)
  clock += 59_000
  await cli.run('usage')
  expect(procs).toHaveLength(1)
  clock += 2_000
  const c = cli.run('usage')
  await flush()
  expect(procs).toHaveLength(2)
  procs[1].finish(FX('usage.json'))
  await c
  const d = cli.run('usage', { force: true })
  await flush()
  expect(procs).toHaveLength(3)
  procs[2].finish(FX('usage.json'))
  await d
})

test('config is cached for 10 minutes', async () => {
  const cli = make()
  const a = cli.run('config')
  await flush()
  procs[0].finish(FX('config.json'))
  await a
  clock += 9 * 60_000
  await cli.run('config')
  expect(procs).toHaveLength(1)
  clock += 2 * 60_000
  const b = cli.run('config')
  await flush()
  expect(procs).toHaveLength(2)
  procs[1].finish(FX('config.json'))
  await b
})

test('at most 4 at a time', async () => {
  const cli = make()
  const cmds: AgyCliCommand[] = ['usage', 'credits', 'config', 'permissions', 'hooks', 'skills']
  const runs = cmds.map((c) => cli.run(c))
  await flush()
  expect(procs).toHaveLength(4)
  procs[0].finish(FX('usage.json'))
  await flush()
  expect(procs).toHaveLength(5)
  for (const p of procs.slice(1)) p.finish(FX('hooks.json'))
  await flush()
  expect(procs).toHaveLength(6)
  procs[5].finish(FX('skills.json'))
  await Promise.all(runs)
  expect(live()).toHaveLength(0)
})

test('times out after 30 s and kills the process', async () => {
  vi.useFakeTimers()
  const cli = make()
  const run = cli.run('usage')
  await vi.advanceTimersByTimeAsync(29_999)
  expect(procs[0].killed).toBe(false)
  await vi.advanceTimersByTimeAsync(2)
  const r = await run
  expect(procs[0].killed).toBe(true)
  expect(r).toMatchObject({ ok: false, reason: 'timeout' })
})

test('exit code 2 means no account quota', async () => {
  const cli = make()
  const run = cli.run('usage')
  await flush()
  procs[0].finish('This login has no account quota', 2)
  expect(await run).toMatchObject({ ok: false, reason: 'no-account-quota' })
})

test('a login prompt is reported as logged out', async () => {
  const cli = make()
  const run = cli.run('credits')
  await flush()
  procs[0].stdout.emit(
    'data',
    Buffer.from(
      'Authentication required. Please visit the URL to log in:\n  https://accounts.google.com/o/oauth2/auth?x=1\n'
    )
  )
  const r = await run
  expect(procs[0].killed).toBe(true)
  expect(r).toMatchObject({ ok: false, reason: 'logged-out' })
  expect(r.text).not.toMatch(/accounts\.google\.com/)
})

test.each(['skills', 'hooks', 'config'] as const)(
  'authenticated %s payload containing "Authentication required" does not trigger logged-out',
  async (cmd) => {
    const cli = make()
    const run = cli.run(cmd)
    await flush()
    const payload = JSON.stringify(
      {
        command: {
          data: [
            {
              name: 'auth-check',
              description:
                'Handles "Authentication required" and Authentication required. Please visit docs.'
            }
          ]
        },
        response: 'Note: Authentication required: see skill docs'
      },
      null,
      2
    )
    procs[0].finish(payload)
    expect(procs[0].killed).toBe(false)
    expect(await run).toMatchObject({
      ok: true,
      command: cmd,
      text: 'Note: Authentication required: see skill docs'
    })
  }
)

test('genuine line-start login prompts after warnings, across chunks, or on stderr trigger logged-out', async () => {
  const cli = make()

  // Split across stdout chunks after a warning line.
  const runStdout = cli.run('skills')
  await flush()
  procs[0].stdout.emit('data', Buffer.from('warning: token missing\nAuthentication '))
  expect(procs[0].killed).toBe(false)
  procs[0].stdout.emit(
    'data',
    Buffer.from(
      'required. Please visit the URL to log in:\n  https://accounts.google.com/o/oauth2/auth?x=1\n'
    )
  )
  const r1 = await runStdout
  expect(procs[0].killed).toBe(true)
  expect(r1).toMatchObject({ ok: false, reason: 'logged-out' })
  expect(r1.text).not.toMatch(/accounts\.google\.com/)

  // Indented colon prompt on stderr after warning lines.
  const runStderr = cli.run('hooks')
  await flush()
  procs[1].stderr.emit(
    'data',
    Buffer.from(
      'warning: retry failed\n  Authentication required: run agy login\n  https://accounts.google.com/o/oauth2/auth?x=2\n'
    )
  )
  const r2 = await runStderr
  expect(procs[1].killed).toBe(true)
  expect(r2).toMatchObject({ ok: false, reason: 'logged-out' })
  expect(r2.text).not.toMatch(/accounts\.google\.com/)

  // Newline-terminated line-start prompt.
  const runNewline = cli.run('config')
  await flush()
  procs[2].stdout.emit(
    'data',
    Buffer.from('Authentication required\nhttps://accounts.google.com/o/oauth2/auth?x=3\n')
  )
  const r3 = await runNewline
  expect(procs[2].killed).toBe(true)
  expect(r3).toMatchObject({ ok: false, reason: 'logged-out' })
  expect(r3.text).not.toMatch(/accounts\.google\.com/)
})

test('unparsed output falls back to text', async () => {
  const cli = make()
  const run = cli.run('hooks')
  await flush()
  procs[0].finish('hello\n')
  expect(await run).toMatchObject({ ok: false, reason: 'unparsed', text: 'hello' })
})

test('a failed run is not cached', async () => {
  const cli = make()
  const a = cli.run('hooks')
  await flush()
  procs[0].finish('hello\n')
  await a
  const b = cli.run('hooks')
  await flush()
  expect(procs).toHaveLength(2)
  procs[1].finish(FX('hooks.json'))
  expect((await b).ok).toBe(true)
})

test('changelog runs `agy changelog` and returns its text', async () => {
  const cli = make()
  const run = cli.changelog()
  await flush()
  expect(procs[0].args).toEqual(['changelog'])
  procs[0].finish('· line one\n· line two\n')
  expect(await run).toBe('· line one\n· line two\n')
})

test('changelog returns full text containing "Authentication required" without killing the process', async () => {
  const cli = make()
  const run = cli.changelog()
  await flush()
  const notes =
    '1.6.2:\n· line one\n· fixed "Authentication required" error on startup\nAuthentication required. Please visit docs.\n'
  procs[0].finish(notes)
  expect(procs[0].killed).toBe(false)
  expect(await run).toBe(notes)
})

test('MCP inventory uses list and strips the command column before caching', async () => {
  const cli = make()
  const p = cli.run('mcp')
  procs[0].finish(
    'NAME  TYPE  STATUS  COMMAND/URL\r\nlocal  stdio  disabled  cmd --key SECRET\r\nremote  http  enabled  https://example.invalid/?token=SECRET\r\n'
  )
  expect(procs[0].args).toEqual(['mcp', 'list'])
  expect(await p).toMatchObject({
    ok: true,
    text: '',
    data: [
      { name: 'local', type: 'stdio', enabled: false },
      { name: 'remote', type: 'http', enabled: true }
    ]
  })
  expect(JSON.stringify(await cli.run('mcp'))).not.toContain('SECRET')
  const empty = cli.run('mcp', { force: true })
  procs[1].finish('No MCP servers configured.\n')
  expect(await empty).toMatchObject({ ok: true, data: [] })
})

test('plugin inventory only keeps display fields', async () => {
  const cli = make()
  const p = cli.run('plugins')
  procs[0].finish(
    '[{"name":"demo","enabled":false,"version":"1.0","path":"SECRET","other":"SECRET"}]'
  )
  expect(procs[0].args).toEqual(['plugin', 'list', '--json'])
  expect(await p).toMatchObject({
    ok: true,
    data: [{ name: 'demo', enabled: false, version: '1.0' }],
    text: ''
  })
  expect(JSON.stringify(await p)).not.toContain('SECRET')
})

test('plugin inventory detects needs review status without leaking extra fields', async () => {
  const cli = make()
  const p = cli.run('plugins')
  procs[0].finish(
    JSON.stringify([
      {
        name: 'lint-guard',
        enabled: false,
        status: 'needs review',
        path: 'SECRET',
        hooks: ['pre']
      },
      { name: 'hook-a', enabled: false, needsReview: true, token: 'SECRET' },
      { name: 'hook-b', enabled: false, needs_review: true },
      { name: 'hook-c', enabled: false, reviewRequired: true },
      { name: 'clean-p', enabled: true, status: 'active' }
    ])
  )
  const res = await p
  expect(res).toMatchObject({
    ok: true,
    data: [
      { name: 'lint-guard', enabled: false, hooks: ['pre'], needsReview: true },
      { name: 'hook-a', enabled: false, needsReview: true },
      { name: 'hook-b', enabled: false, needsReview: true },
      { name: 'hook-c', enabled: false, needsReview: true },
      { name: 'clean-p', enabled: true }
    ]
  })
  expect(JSON.stringify(res)).not.toContain('SECRET')
  expect((res.ok && Array.isArray(res.data) && res.data[4]) || {}).not.toHaveProperty('needsReview')
})

test.each(['mcp', 'plugins'] as const)(
  'never exposes %s output on failure or unknown format',
  async (cmd) => {
    const cli = make()
    for (const code of [0, 1, 2]) {
      const p = cli.run(cmd)
      procs.at(-1)!.finish('SECRET', code)
      expect(await p).toMatchObject({ ok: false, text: '' })
    }
  }
)

test('MCP workspace inventory runs in the target directory without polluting global cache', async () => {
  const cli = make()
  const global = cli.run('mcp')
  const local = cli.workspaceMcpNames('C:/other')
  expect(procs[1].opts.cwd).toBe('C:/other')
  expect(procs[1].args).toEqual(['mcp', 'list'])
  procs[1].finish('NAME  TYPE  STATUS  COMMAND/URL\nlocal  stdio  enabled  cmd --key SECRET\n')
  procs[0].finish('No MCP servers configured.\n')
  await global
  expect(await local).toEqual(['local'])
  expect(await cli.run('mcp')).toMatchObject({ data: [] })
})

test('workspace keys supplement empty CLI results without disclosing config values or crossing projects', async () => {
  const root = mkdtempSync(resolve(tmpdir(), 'mcp-names-'))
  const cli = make()
  const read = (cwd: string) => {
    const query = cli.workspaceMcpNames(cwd)
    procs.at(-1)!.finish('No MCP servers configured.\n')
    return query
  }
  try {
    mkdirSync(resolve(root, '.agents'))
    const path = resolve(root, '.agents', 'mcp_config.json')
    writeFileSync(path, '\uFEFF{"mcpServers":{"DO-CS":{"command":"fake","env":{"KEY":"SECRET"}}}}')
    expect(await read(root)).toEqual(['DO-CS'])
    expect(await read(resolve(root, 'other'))).toEqual([])
    for (const text of ['SECRET{', '{"mcpServers":[]}', ' '.repeat(1024 * 1024 + 1)]) {
      writeFileSync(path, text)
      await expect(read(root)).rejects.toThrow(/^MCP_LIST$/)
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('setAgyPath updates the spawned binary and clearCache clears changelog cache', async () => {
  const cli = make()
  const log1 = cli.changelog()
  await flush()
  expect(procs[0].cmd).toBe('C:\\agy.exe')
  procs[0].finish('1.6.0 notes\n')
  expect(await log1).toBe('1.6.0 notes\n')

  // Cached while TTL has not expired
  expect(await cli.changelog()).toBe('1.6.0 notes\n')
  expect(procs).toHaveLength(1)

  cli.setAgyPath('C:\\new\\agy.exe')
  cli.clearCache()

  const log2 = cli.changelog()
  await flush()
  expect(procs).toHaveLength(2)
  expect(procs[1].cmd).toBe('C:\\new\\agy.exe')
  procs[1].finish('1.6.1 notes\n')
  expect(await log2).toBe('1.6.1 notes\n')

  const usage = cli.run('usage')
  await flush()
  expect(procs[2].cmd).toBe('C:\\new\\agy.exe')
  procs[2].finish(FX('usage.json'))
  await usage
})

test('clearCache invalidates in-flight run() so post-reload calls do not join and stale completions do not poison cache', async () => {
  const cli = make()
  const staleRun = cli.run('usage')
  await flush()
  expect(procs).toHaveLength(1)
  expect(procs[0].cmd).toBe('C:\\agy.exe')

  cli.setAgyPath('C:\\new\\agy.exe')
  cli.clearCache()

  const freshRun = cli.run('usage')
  await flush()
  expect(procs).toHaveLength(2)
  expect(procs[1].cmd).toBe('C:\\new\\agy.exe')

  // Stale pre-reload completion must not overwrite cache or drop fresh inflight entry.
  procs[0].finish(JSON.stringify({ command: { data: { stale: true } }, response: 'stale' }))
  await staleRun

  const joinedFresh = cli.run('usage')
  await flush()
  expect(procs).toHaveLength(2)

  procs[1].finish(JSON.stringify({ command: { data: { fresh: true } }, response: 'fresh' }))
  expect(await freshRun).toMatchObject({ ok: true, data: { fresh: true } })
  expect(await joinedFresh).toMatchObject({ ok: true, data: { fresh: true } })
  expect(await cli.run('usage')).toMatchObject({ ok: true, data: { fresh: true } })
  expect(procs).toHaveLength(2)

  // Stale completion arriving after clearCache with no fresh call also must not populate cache.
  const staleRun2 = cli.run('credits')
  await flush()
  cli.clearCache()
  procs[2].finish(JSON.stringify({ command: { data: { remaining_credits: 999 } }, response: '' }))
  await staleRun2

  const postClearCredits = cli.run('credits')
  await flush()
  expect(procs).toHaveLength(4)
  procs[3].finish(JSON.stringify({ command: { data: { remaining_credits: 5 } }, response: '' }))
  expect(await postClearCredits).toMatchObject({ ok: true, data: { remaining_credits: 5 } })
})

test('clearCache prevents stale in-flight changelog() from poisoning changelogCache', async () => {
  const cli = make()
  const staleLog = cli.changelog()
  await flush()
  expect(procs).toHaveLength(1)

  cli.setAgyPath('C:\\new\\agy.exe')
  cli.clearCache()

  const freshLog = cli.changelog()
  await flush()
  expect(procs).toHaveLength(2)
  expect(procs[1].cmd).toBe('C:\\new\\agy.exe')

  // Stale completion arriving after clearCache must neither poison cache nor drop fresh inflight.
  procs[0].finish('stale 1.6.0 notes\n')
  await staleLog

  const joinedFresh = cli.changelog()
  await flush()
  expect(procs).toHaveLength(2)

  procs[1].finish('fresh 1.6.1 notes\n')
  expect(await freshLog).toBe('fresh 1.6.1 notes\n')
  expect(await joinedFresh).toBe('fresh 1.6.1 notes\n')
  expect(await cli.changelog()).toBe('fresh 1.6.1 notes\n')
})

test('concurrent changelog() calls coalesce to one process and failed runs do not stay cached', async () => {
  const cli = make()
  const a = cli.changelog()
  const b = cli.changelog()
  await flush()
  expect(procs).toHaveLength(1)
  expect(a).toBe(b)

  procs[0].finish('temporary error\n', 1)
  expect(await a).toBe('')

  const c = cli.changelog()
  const d = cli.changelog()
  await flush()
  expect(procs).toHaveLength(2)
  procs[1].finish('1.6.3 notes\n')
  expect(await c).toBe('1.6.3 notes\n')
  expect(await d).toBe('1.6.3 notes\n')
  expect(await cli.changelog()).toBe('1.6.3 notes\n')
  expect(procs).toHaveLength(2)
})

test('changelog strips VT sequences, masks secrets, and returns empty on timeout', async () => {
  vi.useFakeTimers()
  const cli = make()
  const p = cli.changelog()
  await Promise.resolve()
  procs[0].finish('\x1b[32m1.6.3\x1b[0m token=sk-secret-value-1234567890123456\n', 0)
  const text = await p
  expect(text).not.toContain('\x1b[')
  expect(text).not.toContain('sk-secret-value-1234567890123456')
  expect(text).toContain('1.6.3')

  cli.clearCache()
  const timed = cli.changelog()
  await Promise.resolve()
  procs[1].stdout.emit('data', Buffer.from('partial secret output'))
  await vi.advanceTimersByTimeAsync(30_005)
  expect(await timed).toBe('')
})

test('LOGIN_PROMPT matches VT-wrapped and Error:/[auth] prefixed prompts', async () => {
  const cli = make()
  const r1 = cli.run('usage')
  await flush()
  procs[0].stderr.emit(
    'data',
    Buffer.from('\x1b[31mError: Authentication required: login\x1b[0m\n')
  )
  expect(await r1).toMatchObject({ ok: false, reason: 'logged-out' })

  const r2 = cli.run('credits')
  await flush()
  procs[1].stdout.emit(
    'data',
    Buffer.from('[auth] Authentication required. Please visit https://example.com\n')
  )
  expect(await r2).toMatchObject({ ok: false, reason: 'logged-out' })
})

test('stdout buffer is capped at 8 MiB', async () => {
  const cli = make()
  const p = cli.changelog()
  await flush()
  const chunk = 'a'.repeat(1024 * 1024)
  for (let i = 0; i < 10; i++) procs[0].stdout.emit('data', Buffer.from(chunk))
  procs[0].emit('close', 0)
  const out = await p
  expect(out.length).toBeLessThanOrEqual(8 * 1024 * 1024)
})

test('force: true never returns an older pre-trigger in-flight request and coalesces concurrent forced triggers', async () => {
  const cli = make()
  const preTrigger = cli.run('usage')
  await flush()
  expect(procs).toHaveLength(1)

  const forced1 = cli.run('usage', { force: true })
  const forced2 = cli.run('usage', { force: true })
  expect(forced1).not.toBe(preTrigger)
  expect(forced2).toBe(forced1)
  // Does not spawn concurrently while the first run is still active.
  await flush()
  expect(procs).toHaveLength(1)

  clock += 5_000
  procs[0].finish(JSON.stringify({ command: { data: { version: 'old' } }, response: 'old' }))
  expect(await preTrigger).toMatchObject({ ok: true, data: { version: 'old' } })

  await flush()
  expect(procs).toHaveLength(2)
  clock += 5_000
  procs[1].finish(JSON.stringify({ command: { data: { version: 'new' } }, response: 'new' }))

  const [r1, r2] = await Promise.all([forced1, forced2])
  expect(r1).toMatchObject({ ok: true, data: { version: 'new' }, fetchedAt: 1_010_000 })
  expect(r2).toBe(r1)
  // Latest forced result populates the cache.
  expect(await cli.run('usage')).toMatchObject({ ok: true, data: { version: 'new' } })
  expect(procs).toHaveLength(2)
})

test('clearCache drops pendingForce so a pre-clear forced request returns failed instead of stale prev and does not spawn', async () => {
  const cli = make()
  const initial = cli.run('usage')
  await flush()
  const pendingForce = cli.run('usage', { force: true })
  cli.clearCache()

  procs[0].finish(JSON.stringify({ command: { data: { version: 'stale' } }, response: 'stale' }))
  const [initialRes, pendingRes] = await Promise.all([initial, pendingForce])
  expect(initialRes).toMatchObject({ ok: true, data: { version: 'stale' } })
  expect(pendingRes).toMatchObject({ ok: false, command: 'usage', reason: 'failed', text: '' })
  await flush()
  expect(procs).toHaveLength(1)
})
