import { mkdtempSync, writeFileSync, rmSync, mkdirSync, symlinkSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import { profiles, localAddress, targetUrl, launchCommand } from '../../src/main/dev-profiles'
import { DevProcesses } from '../../src/main/dev-processes'
import { DevWorkspace } from '../../src/main/dev-workspace'

const mocks = vi.hoisted(() => ({ spawn: vi.fn() }))
vi.mock('node-pty', () => mocks)
vi.mock('electron', () => ({ WebContentsView: vi.fn() }))
let root: string, cwd: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'desktop-dev-'))
  cwd = join(root, 'project')
  mkdirSync(cwd)
  mocks.spawn.mockReset().mockImplementation(() => {
    const p = new EventEmitter()
    return {
      write: vi.fn(),
      kill: vi.fn(),
      resize: vi.fn(),
      onData: (cb: () => void) => p.on('data', cb),
      onExit: (cb: () => void) => p.on('exit', cb),
      p
    }
  })
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})
function config(dir: string, fields: Record<string, unknown> = {}): void {
  mkdirSync(join(cwd, dir), { recursive: true })
  writeFileSync(
    join(cwd, dir, 'launch.json'),
    JSON.stringify({
      configurations: [
        {
          name: 'web',
          runtimeExecutable: 'npm',
          runtimeArgs: ['run', 'dev'],
          port: 5173,
          ...fields
        }
      ]
    })
  )
}
test('prefers .agy definitions, supports Claude format and rejects project escapes', () => {
  config('.claude')
  expect(profiles(cwd)[0].port).toBe(5173)
  config('.agy', { port: 4199 })
  expect(profiles(cwd)[0].port).toBe(4199)
  config('.agy', { cwd: '..' })
  expect(() => profiles(cwd)).toThrow()
  symlinkSync(root, join(cwd, 'out'), 'junction')
  config('.agy', { cwd: 'out' })
  expect(() => profiles(cwd)).toThrow()
})
test('launch config cannot hide cmd operators or controls in args', () => {
  config('.agy', { runtimeArgs: ['run', 'build & whoami'] })
  expect(() => launchCommand(profiles(cwd)[0])).toThrow()
  config('.agy', { runtimeArgs: ['dev\nmore'] })
  expect(() => profiles(cwd)).toThrow()
})
test.each([
  'file:///C:/x',
  'javascript:alert(1)',
  'data:text/html,abc',
  'http://internal.example',
  'https://a:b@x.net',
  'http://127.0.0.1.evil.org',
  'chrome://settings',
  'http://localhost:65536'
])('refuses unsafe target %s', (x) => {
  expect(() => targetUrl(x)).toThrow()
})
test('distinguishes loopback server output from arbitrary web links', () => {
  expect(targetUrl('localhost:5173').origin).toBe('http://localhost:5173')
  expect(localAddress('http://localhost:4321 / http://0.0.0.0:5544')).toBe('http://127.0.0.1:5544/')
  expect(localAddress('https://example.org:9999')).toBeUndefined()
})
test('process ownership, bounded scrollback and restart prevent a late exit from closing the replacement', () => {
  const p = new DevProcesses(cwd, vi.fn(), vi.fn(), vi.fn())
  const id = p.open('CMD')
  const first = mocks.spawn.mock.results[0].value
  p.write(id, 'echo sample\r')
  expect(first.write).toHaveBeenCalled()
  p.resize(id, 80, 30)
  expect(first.resize).toHaveBeenCalledWith(80, 30)
  expect(() => p.resize(id, -1, 2)).toThrow()
  p.restart(id)
  expect(first.kill).toHaveBeenCalled()
  first.p.emit('exit', { exitCode: 1 })
  expect(p.list()[0].code).toBeUndefined()
  const second = mocks.spawn.mock.results[1].value
  second.p.emit('data', 'Z'.repeat(300000))
  second.p.emit('exit', { exitCode: 5 })
  expect(p.list()[0].output.length).toBe(192 * 1024)
  expect(p.list()[0].code).toBe(5)
  expect(() => p.write(id, 'anything')).toThrow()
  p.dispose()
})
test('servers need consent, tools are scoped to the current session, late approvals cannot run', async () => {
  config('.agy')
  const confirm = vi.fn(async () => false)
  const ws = new DevWorkspace(
    () => null,
    (id) => (id === 'missing' ? null : cwd),
    vi.fn(),
    confirm
  )
  await expect(ws.act('missing', { kind: 'open', shell: 'CMD' })).rejects.toThrow('DEV_SESSION')
  expect((await ws.act('a', { kind: 'start', name: 'web' })).cancelled).toBe(true)
  expect(mocks.spawn).not.toHaveBeenCalled()
  const state = await ws.act('a', { kind: 'open', shell: 'CMD' })
  const id = state.selected!
  await expect(ws.act('b', { kind: 'input', id, data: 'x' })).rejects.toThrow()
  expect(
    await ws.model('a', 'dev_terminal_run', { id, command: 'echo NO' }, false, () => true)
  ).toEqual({ cancelled: true })
  let current = true
  confirm.mockImplementation(async () => {
    current = false
    return true
  })
  await expect(
    ws.model('a', 'dev_terminal_run', { id, command: 'echo NO' }, false, () => current)
  ).rejects.toThrow('DEV_CANCELLED')
  expect(mocks.spawn.mock.results[0].value.write).not.toHaveBeenCalled()
  await expect(
    ws.model('a', 'dev_preview_navigate', { url: 'https://example.org' }, true, () => true)
  ).rejects.toThrow()
  ws.dispose()
  expect(mocks.spawn.mock.results[0].value.kill).toHaveBeenCalledOnce()
})

test('a configured port already serving a different app is not auto-opened', async () => {
  const server = createServer((s) => s.end())
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const address = server.address()
    if (!address || typeof address === 'string') throw Error('missing port')
    config('.agy', { port: address.port })
    const ws = new DevWorkspace(
      () => null,
      () => cwd,
      vi.fn(),
      async () => true
    )
    await expect(ws.act('a', { kind: 'start', name: 'web' })).rejects.toThrow('DEV_PORT')
    expect(mocks.spawn).not.toHaveBeenCalled()
    ws.dispose()
  } finally {
    server.close()
  }
})
test('a background terminal can answer ConPTY before xterm attaches and the model can read it', async () => {
  const push = vi.fn()
  const confirm = vi.fn(async () => false)
  const ws = new DevWorkspace(
    () => null,
    () => cwd,
    push,
    confirm
  )
  const { id } = (await ws.model(
    'a',
    'dev_terminal_run',
    { command: 'echo test' },
    true,
    () => true
  )) as { id: string }
  const p = mocks.spawn.mock.results[0].value
  expect(p.write).toHaveBeenCalledWith('echo test\r')
  p.p.emit('data', '\x1b[c\x1b[31mtest\x1b[0m')
  expect(p.write).toHaveBeenCalledWith('\x1b[?1;2c')
  p.p.emit('exit', { exitCode: 0 })
  expect(await ws.model('a', 'dev_terminal_read', { id }, true, () => true)).toBe('test')
  expect(confirm).not.toHaveBeenCalled()
  expect(push).toHaveBeenCalledWith({
    type: 'dev',
    sessionId: 'a',
    event: 'show',
    pane: 'terminal',
    id
  })
  ws.dispose()
})

test('launch secrets are passed to the child, never sent back in profile or terminal snapshots', async () => {
  config('.agy', { port: undefined, env: { TEST_VALUE: 'not-for-renderer' } })
  const ws = new DevWorkspace(
    () => null,
    () => cwd,
    vi.fn(),
    async () => true
  )
  try {
    const list = await ws.act('a', { kind: 'profiles' })
    expect(JSON.stringify(list)).not.toContain('not-for-renderer')
    const state = await ws.act('a', { kind: 'start', name: 'web' })
    expect(JSON.stringify(state)).not.toContain('not-for-renderer')
    expect(mocks.spawn.mock.calls[0][2].env.TEST_VALUE).toBe('not-for-renderer')
    expect(state.terminals[0].started).toBeGreaterThan(0)
    const stopped = await ws.act('a', { kind: 'stop', id: state.selected! })
    expect(stopped.terminals[0].ended).toBeGreaterThanOrEqual(state.terminals[0].started!)
  } finally {
    ws.dispose()
  }
})
