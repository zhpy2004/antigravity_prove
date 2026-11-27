import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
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
