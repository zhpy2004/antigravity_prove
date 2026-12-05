import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ACTIVATE_TIMEOUT_MS, PluginHost } from '../../src/main/plugins/plugin-host'
import { PluginStore } from '../../src/main/plugins/plugin-store'
import type { MainPlugin } from '../../src/main/plugins/types'
import { badMain, fakeCalls, fakeMain, resetFakeCalls } from '../fixtures/plugins/fake.main'

const dirs: string[] = []
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), 'plugin-host-'))
  dirs.push(d)
  return d
}

function makeHost(
  plugins: MainPlugin[],
  isEnabled: (id: string) => boolean = () => true,
  extra: { log?: (m: string) => void; dataDir?: string; activateTimeoutMs?: number } = {}
): PluginHost {
  return new PluginHost({
    plugins,
    dataDir: extra.dataDir ?? tmp(),
    isEnabled,
    broadcast: () => {},
    send: async () => 'sent',
    appWindow: () => null,
    sessionCwd: () => null,
    log: extra.log,
    activateTimeoutMs: extra.activateTimeoutMs
  })
}

beforeEach(resetFakeCalls)
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

describe('PluginHost', () => {
  test('starts enabled plugins only', async () => {
    const host = makeHost([fakeMain], () => false)
    await host.start()
    expect(fakeCalls.activate).toBe(0)
    expect(host.list().map((p) => [p.id, p.enabled])).toEqual([['fake', false]])
    expect(host.active()).toEqual([])
  })

  test('activate failure disables only that plugin', async () => {
    const logs: string[] = []
    const host = makeHost([badMain, fakeMain], () => true, { log: (m) => logs.push(m) })
    await expect(host.start()).resolves.toBeUndefined()
    const bad = host.list().find((p) => p.id === 'bad')
    expect(bad?.failed).toContain('activate exploded')
    expect(host.list().find((p) => p.id === 'fake')?.failed).toBeUndefined()
    expect(host.active()).toEqual([fakeMain])
    expect(logs.some((l) => l.includes('bad'))).toBe(true)
    await expect(host.call('bad', 'echo', [])).rejects.toThrow('unknown plugin method')
  })

  test('a plugin whose tool name is too long for agy is not activated, with a clear error', async () => {
    const logs: string[] = []
    let activated = 0
    const long: MainPlugin = {
      ...fakeMain,
      manifest: { ...fakeMain.manifest, id: 'longtools' },
      activate: () => void activated++,
      features: [
        {
          ...fakeMain.features![0],
          tools: [{ name: 'x'.repeat(60), description: 'x', inputSchema: { type: 'object' } }]
        }
      ]
    }
    const host = makeHost([long, fakeMain], () => true, { log: (m) => logs.push(m) })
    await host.start()
    expect(activated).toBe(0)
    expect(host.active()).toEqual([fakeMain])
    const failed = host.list().find((p) => p.id === 'longtools')?.failed
    expect(failed).toContain(`mcp_agyhost_longtools_${'x'.repeat(60)}`)
    expect(failed).toContain('64')
    expect(logs.some((l) => l.includes('longtools'))).toBe(true)
  })

  test('a plugin with an invalid id is not activated', async () => {
    const host = makeHost([{ ...fakeMain, manifest: { ...fakeMain.manifest, id: 'a'.repeat(32) } }])
    await host.start()
    expect(fakeCalls.activate).toBe(0)
    expect(host.list()[0].failed).toMatch(/plugin id/i)
  })

  test('call routes to an active plugin method', async () => {
    const host = makeHost([fakeMain])
    await host.start()
    await expect(host.call('fake', 'echo', [3])).resolves.toBe(3)
    await expect(host.call('fake', 'nope', [])).rejects.toThrow('unknown plugin method')
    await expect(host.call('other', 'echo', [])).rejects.toThrow('unknown plugin method')
    await expect(host.call('fake', 'toString', [])).rejects.toThrow('unknown plugin method')
    await expect(host.call('fake', 'constructor', [])).rejects.toThrow('unknown plugin method')
    await host.setEnabled('fake', false)
    await expect(host.call('fake', 'echo', [3])).rejects.toThrow('unknown plugin method')
  })

  test('method errors are rejected, not thrown out of the host', async () => {
    const host = makeHost([fakeMain])
    await host.start()
    let threw = false
    let p: Promise<unknown> | undefined
    try {
      p = host.call('fake', 'boom', [])
    } catch {
      threw = true
    }
    expect(threw).toBe(false)
    await expect(p).rejects.toThrow('boom')
  })

  test('setEnabled toggles activate and deactivate', async () => {
    const host = makeHost([fakeMain], () => false)
    await host.start()
    expect(fakeCalls.activate).toBe(0)
    await host.setEnabled('fake', true)
    expect(fakeCalls.activate).toBe(1)
    expect(host.active()).toEqual([fakeMain])
    expect(host.list()[0].enabled).toBe(true)
    await host.setEnabled('fake', true) // already on: no second activate
    expect(fakeCalls.activate).toBe(1)
    await host.setEnabled('fake', false)
    expect(fakeCalls.deactivate).toBe(1)
    expect(host.active()).toEqual([])
    expect(host.list()[0].enabled).toBe(false)
    await host.setEnabled('fake', false) // already off: no second deactivate
    expect(fakeCalls.deactivate).toBe(1)
    await expect(host.setEnabled('missing', true)).resolves.toBeUndefined()
  })

  test('a throwing deactivate still turns the plugin off', async () => {
    const shaky: MainPlugin = {
      ...fakeMain,
      manifest: { ...fakeMain.manifest, id: 'shaky' },
      deactivate() {
        throw new Error('nope')
      }
    }
    const host = makeHost([shaky])
    await host.start()
    await expect(host.setEnabled('shaky', false)).resolves.toBeUndefined()
    expect(host.active()).toEqual([])
  })

  test('windowFocus reaches subscribers and unsubscribe works', async () => {
    const host = makeHost([fakeMain])
    await host.start()
    const seen: boolean[] = []
    const off = fakeCalls.host!.onWindowFocus((f) => seen.push(f))
    host.windowFocus(true)
    host.windowFocus(false)
    expect(seen).toEqual([true, false])
    off()
    host.windowFocus(true)
    expect(seen).toEqual([true, false])
  })

  test('a throwing focus subscriber does not stop the others', async () => {
    const host = makeHost([fakeMain])
    await host.start()
    const seen: boolean[] = []
    fakeCalls.host!.onWindowFocus(() => {
      throw new Error('x')
    })
    fakeCalls.host!.onWindowFocus((f) => seen.push(f))
    host.windowFocus(true)
    expect(seen).toEqual([true])
  })

  test('deactivating drops the plugin focus subscriptions', async () => {
    const host = makeHost([fakeMain])
    await host.start()
    const seen: boolean[] = []
    fakeCalls.host!.onWindowFocus((f) => seen.push(f))
    await host.setEnabled('fake', false)
    host.windowFocus(true)
    expect(seen).toEqual([])
  })

  test('the plugin host handle is wired to the services and a per-plugin store', async () => {
    const dataDir = tmp()
    const events: unknown[] = []
    const host = new PluginHost({
      plugins: [fakeMain],
      dataDir,
      isEnabled: () => true,
      broadcast: (id, event, data) => events.push([id, event, data]),
      send: async (sid, text) => (sid === 's1' && text === 'hi' ? 'queued' : 'sent'),
      appWindow: () => null,
      sessionCwd: (sid) => (sid === 's1' ? 'C:/p' : null)
    })
    await host.start()
    const h = fakeCalls.host!
    expect(h.pluginId).toBe('fake')
    h.broadcast('ping', { n: 1 })
    expect(events).toEqual([['fake', 'ping', { n: 1 }]])
    await expect(h.send('s1', 'hi')).resolves.toBe('queued')
    expect(h.sessionCwd('s1')).toBe('C:/p')
    expect(h.sessionCwd('s2')).toBeNull()
    expect(h.appWindow()).toBeNull()
    h.store.write('prefs', { a: 1 })
    expect(existsSync(join(dataDir, 'fake', 'prefs.json'))).toBe(true)
  })
})

describe('PluginStore', () => {
  test('store round-trips and survives corrupt files', () => {
    const dir = join(tmp(), 'p1')
    const store = new PluginStore(dir)
    expect(store.read('state', { a: 0 })).toEqual({ a: 0 })
    store.write('state', { a: 1 })
    expect(store.read('state', { a: 0 })).toEqual({ a: 1 })
    expect(new PluginStore(dir).read('state', null)).toEqual({ a: 1 })
    expect(existsSync(join(dir, 'state.json.tmp'))).toBe(false)
    writeFileSync(join(dir, 'state.json'), '{', 'utf8')
    expect(store.read('state', { a: 0 })).toEqual({ a: 0 })
    expect(() => store.write('../x', 1)).toThrow()
    expect(() => store.write('', 1)).toThrow()
    expect(() => store.write('A', 1)).toThrow()
    expect(() => store.write('a'.repeat(41), 1)).toThrow()
    expect(() => store.read('../x', 0)).toThrow()
    store.write('a'.repeat(40), 2)
    expect(JSON.parse(readFileSync(join(dir, `${'a'.repeat(40)}.json`), 'utf8'))).toBe(2)
  })
})

describe('PluginHost overlapping changes', () => {
  function deferred(): { promise: Promise<void>; resolve(): void; reject(e: Error): void } {
    let resolve!: () => void
    let reject!: (e: Error) => void
    const promise = new Promise<void>((res, rej) => {
      resolve = res
      reject = rej
    })
    return { promise, resolve, reject }
  }

  /** A plugin whose activate stays pending until the test settles the matching deferred. */
  function slowPlugin(): {
    plugin: MainPlugin
    gates: ReturnType<typeof deferred>[]
    counts: { activate: number; deactivate: number }
  } {
    const gates: ReturnType<typeof deferred>[] = []
    const counts = { activate: 0, deactivate: 0 }
    const plugin: MainPlugin = {
      manifest: { ...fakeMain.manifest, id: 'slow' },
      activate() {
        counts.activate++
        const g = deferred()
        gates.push(g)
        return g.promise
      },
      deactivate() {
        counts.deactivate++
      },
      methods: { echo: (x) => x }
    }
    return { plugin, gates, counts }
  }

  /** Lets queued microtasks run so a pending activate has been entered. */
  const flush = async (): Promise<void> => {
    for (let i = 0; i < 5; i++) await Promise.resolve()
  }

  test('on then off while activate is pending ends inactive and deactivates once', async () => {
    const { plugin, gates, counts } = slowPlugin()
    const host = makeHost([plugin], () => false)
    await host.start()
    const on = host.setEnabled('slow', true)
    await flush()
    expect(counts.activate).toBe(1)
    const off = host.setEnabled('slow', false)
    gates[0].resolve()
    await Promise.all([on, off])
    expect(host.active()).toEqual([])
    expect(host.list()[0].enabled).toBe(false)
    expect(counts).toEqual({ activate: 1, deactivate: 1 })
    await expect(host.call('slow', 'echo', [1])).rejects.toThrow('unknown plugin method')
  })

  test('on then on activates once', async () => {
    const { plugin, gates, counts } = slowPlugin()
    const host = makeHost([plugin], () => false)
    await host.start()
    const a = host.setEnabled('slow', true)
    const b = host.setEnabled('slow', true)
    await flush()
    gates[0].resolve()
    await Promise.all([a, b])
    expect(counts.activate).toBe(1)
    expect(host.active()).toEqual([plugin])
  })

  test('start overlapping setEnabled activates once', async () => {
    const { plugin, gates, counts } = slowPlugin()
    const host = makeHost([plugin], () => true)
    const started = host.start()
    const on = host.setEnabled('slow', true)
    await flush()
    gates[0].resolve()
    await Promise.all([started, on])
    expect(counts.activate).toBe(1)
    expect(host.active()).toEqual([plugin])
  })

  test('activate that rejects after being turned off leaves no failed flag', async () => {
    const { plugin, gates, counts } = slowPlugin()
    const logs: string[] = []
    const host = makeHost([plugin], () => false, { log: (m) => logs.push(m) })
    await host.start()
    const on = host.setEnabled('slow', true)
    await flush()
    const off = host.setEnabled('slow', false)
    gates[0].reject(new Error('late failure'))
    await Promise.all([on, off])
    expect(host.list()[0]).toMatchObject({ enabled: false })
    expect(host.list()[0].failed).toBeUndefined()
    expect(host.active()).toEqual([])
    expect(counts.deactivate).toBe(0)
    expect(logs.some((l) => l.includes('late failure'))).toBe(true)
  })

  test('turning back on after a failed activate retries it', async () => {
    const { plugin, gates, counts } = slowPlugin()
    const host = makeHost([plugin], () => false)
    await host.start()
    const first = host.setEnabled('slow', true)
    await flush()
    gates[0].reject(new Error('first'))
    await first
    expect(host.list()[0].failed).toContain('first')
    const second = host.setEnabled('slow', true)
    await flush()
    gates[1].resolve()
    await second
    expect(counts.activate).toBe(2)
    expect(host.list()[0].failed).toBeUndefined()
    expect(host.active()).toEqual([plugin])
  })
  test('an activate that hangs times out: marked failed, the others still start', async () => {
    const { plugin, counts } = slowPlugin()
    const logs: string[] = []
    const host = makeHost([plugin, fakeMain], () => true, {
      log: (m) => logs.push(m),
      activateTimeoutMs: 30
    })
    await expect(host.start()).resolves.toBeUndefined() // never settles the gate
    expect(counts.activate).toBe(1)
    expect(host.list().find((p) => p.id === 'slow')?.failed).toMatch(/timed out/)
    expect(host.active()).toEqual([fakeMain])
    expect(logs.some((l) => l.includes('slow') && l.includes('timed out'))).toBe(true)
    await expect(host.call('slow', 'echo', [1])).rejects.toThrow('unknown plugin method')
  })

  test('a timed-out activate that finishes later is cleaned up and stays inactive', async () => {
    let gate!: ReturnType<typeof deferred>
    const counts = { deactivate: 0, focus: 0 }
    const plugin: MainPlugin = {
      manifest: { ...fakeMain.manifest, id: 'late' },
      activate(h) {
        gate = deferred()
        return gate.promise.then(() => {
          h.onWindowFocus(() => counts.focus++)
        })
      },
      deactivate() {
        counts.deactivate++
      }
    }
    const host = makeHost([plugin], () => true, { activateTimeoutMs: 20 })
    await host.start()
    expect(host.list()[0].failed).toMatch(/timed out/)
    gate.resolve()
    await new Promise((r) => setTimeout(r, 10))
    expect(host.active()).toEqual([])
    expect(counts.deactivate).toBe(1)
    host.windowFocus(true)
    expect(counts.focus).toBe(0)
    expect(host.list()[0].failed).toMatch(/timed out/)
  })

  test('turning a timed-out plugin off and on retries the activate', async () => {
    const { plugin, gates, counts } = slowPlugin()
    const host = makeHost([plugin], () => true, { activateTimeoutMs: 20 })
    await host.start()
    expect(host.list()[0].failed).toMatch(/timed out/)
    await host.setEnabled('slow', false)
    expect(host.list()[0].failed).toBeUndefined()
    const on = host.setEnabled('slow', true)
    await flush()
    gates[1].resolve()
    await on
    expect(counts.activate).toBe(2)
    expect(host.active()).toEqual([plugin])
  })

  test('the default activate timeout is a few seconds', () => {
    expect(ACTIVATE_TIMEOUT_MS).toBeGreaterThanOrEqual(5_000)
    expect(ACTIVATE_TIMEOUT_MS).toBeLessThanOrEqual(30_000)
  })
})
