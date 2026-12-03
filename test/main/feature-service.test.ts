import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FeatureService, sanitizeFeatures } from '../../src/main/plugins/feature-service'
import { PluginHost } from '../../src/main/plugins/plugin-host'
import { SessionFeatureStore } from '../../src/main/plugins/session-features'
import type { MainPlugin } from '../../src/main/plugins/types'
import { fakeMain } from '../fixtures/plugins/fake.main'

/** A second plugin, to show that toggling one feature pins the others too. */
const otherMain: MainPlugin = {
  manifest: {
    id: 'other',
    name: { zh: '另一个', en: 'Other' },
    version: '0.0.0',
    description: { zh: '测试', en: 'Test' }
  },
  activate() {
    /* nothing to set up */
  },
  features: [
    {
      id: 'extra',
      label: { zh: '额外', en: 'Extra' },
      defaultOn: () => true,
      tools: []
    }
  ]
}

type Mgr = { reloadSession(id: string): Promise<'reloaded' | 'deferred'> }

async function setup(plugins: MainPlugin[] = [fakeMain]): Promise<{
  service: FeatureService
  store: SessionFeatureStore
}> {
  const dir = mkdtempSync(join(tmpdir(), 'feature-service-'))
  const host = new PluginHost({
    plugins,
    dataDir: join(dir, 'plugins'),
    isEnabled: () => true,
    broadcast: () => {},
    send: async () => 'sent',
    appWindow: () => null,
    sessionCwd: () => null
  })
  await host.start()
  const store = new SessionFeatureStore(join(dir, 'session-features.json'))
  return { service: new FeatureService({ host, store }), store }
}

test('list(null) gives the defaults, list(id) the stored value', async () => {
  const { service, store } = await setup()
  expect(service.list(null)).toEqual([
    {
      key: 'fake.note',
      pluginId: 'fake',
      featureId: 'note',
      label: { zh: '笔记', en: 'Note' },
      on: false
    }
  ])
  store.set('s1', { 'fake.note': true })
  expect(service.list('s1')[0].on).toBe(true)
  expect(service.list('s2')[0].on).toBe(false)
})

test('setSessionFeature stores the new value and returns the reload result', async () => {
  const { service, store } = await setup()
  const mgr: Mgr = { reloadSession: vi.fn(async () => 'reloaded' as const) }
  expect(await service.setSessionFeature('s1', 'fake.note', true, mgr)).toBe('reloaded')
  expect(store.get('s1')).toEqual({ 'fake.note': true })
  expect(mgr.reloadSession).toHaveBeenCalledWith('s1')
})

test('a deferred reload keeps the stored value', async () => {
  const { service, store } = await setup()
  const mgr: Mgr = { reloadSession: async () => 'deferred' }
  expect(await service.setSessionFeature('s1', 'fake.note', true, mgr)).toBe('deferred')
  expect(store.get('s1')).toEqual({ 'fake.note': true })
})

test('setSessionFeature pins the whole resolved map, not only the toggled key', async () => {
  const { service, store } = await setup([fakeMain, otherMain])
  let seen: Record<string, boolean> | undefined
  const mgr: Mgr = {
    reloadSession: async (id) => {
      seen = store.get(id)
      return 'reloaded'
    }
  }
  await service.setSessionFeature('s1', 'fake.note', true, mgr)
  expect(seen).toEqual({ 'fake.note': true, 'other.extra': true })
  expect(store.get('s1')).toEqual({ 'fake.note': true, 'other.extra': true })
})

test('a failed reload restores the previous stored map and rethrows', async () => {
  const { service, store } = await setup([fakeMain, otherMain])
  store.set('s1', { 'fake.note': false, 'other.extra': false, 'gone.x': true })
  const mgr: Mgr = {
    reloadSession: async () => {
      throw new Error('load failed')
    }
  }
  await expect(service.setSessionFeature('s1', 'fake.note', true, mgr)).rejects.toThrow(
    'load failed'
  )
  expect(store.get('s1')).toEqual({ 'fake.note': false, 'other.extra': false, 'gone.x': true })
})

test('a failed reload with nothing stored before leaves the resolved defaults', async () => {
  const { service, store } = await setup()
  const mgr: Mgr = {
    reloadSession: async () => {
      throw new Error('nope')
    }
  }
  await expect(service.setSessionFeature('s1', 'fake.note', true, mgr)).rejects.toThrow('nope')
  expect(service.list('s1')[0].on).toBe(false)
  expect(store.get('s1')?.['fake.note']).toBe(false)
})

test('a session that is not loaded only stores the value', async () => {
  const { service, store } = await setup()
  const mgr = {
    isLoaded: () => false,
    reloadSession: vi.fn(async () => {
      throw new Error('not loaded')
    })
  }
  expect(await service.setSessionFeature('s1', 'fake.note', true, mgr)).toBe('reloaded')
  expect(mgr.reloadSession).not.toHaveBeenCalled()
  expect(store.get('s1')).toEqual({ 'fake.note': true })
})

test('an unknown feature key is rejected and nothing is stored', async () => {
  const { service, store } = await setup()
  const mgr: Mgr = { reloadSession: vi.fn(async () => 'reloaded' as const) }
  await expect(service.setSessionFeature('s1', 'fake.nope', true, mgr)).rejects.toThrow(
    /unknown feature/
  )
  await expect(service.setSessionFeature('s1', '__proto__', true, mgr)).rejects.toThrow(
    /unknown feature/
  )
  expect(store.get('s1')).toBeUndefined()
  expect(mgr.reloadSession).not.toHaveBeenCalled()
})

test('reloadAll runs at most 2 at a time and one failure does not stop the rest', async () => {
  const { service } = await setup()
  let running = 0
  let max = 0
  const done: string[] = []
  const mgr: Mgr = {
    reloadSession: async (id) => {
      running++
      max = Math.max(max, running)
      await new Promise((r) => setTimeout(r, 5))
      running--
      if (id === 's2') throw new Error('s2 failed')
      done.push(id)
      return 'reloaded'
    }
  }
  await service.reloadAll(['s1', 's2', 's3', 's4', 's5'], mgr)
  expect(max).toBe(2)
  expect(done.sort()).toEqual(['s1', 's3', 's4', 's5'])
})

test('reloadAll with a custom limit and an empty list', async () => {
  const { service } = await setup()
  let running = 0
  let max = 0
  const mgr: Mgr = {
    reloadSession: async () => {
      running++
      max = Math.max(max, running)
      await new Promise((r) => setTimeout(r, 5))
      running--
      return 'reloaded'
    }
  }
  await service.reloadAll([], mgr)
  expect(max).toBe(0)
  await service.reloadAll(['a', 'b', 'c', 'd'], mgr, 3)
  expect(max).toBe(3)
})

test('sanitizeFeatures keeps a plain object of booleans and drops everything else', () => {
  expect(sanitizeFeatures({ 'fake.note': true, a: false, b: 'yes', c: 1, d: null })).toEqual({
    'fake.note': true,
    a: false
  })
  for (const bad of [undefined, null, 'x', 5, true, ['a'], () => {}])
    expect(sanitizeFeatures(bad)).toBeUndefined()
  expect(sanitizeFeatures(JSON.parse('{"__proto__": true}'))).toEqual(
    JSON.parse('{"__proto__": true}')
  )
})

test('resolve ignores a non-boolean initial value', async () => {
  const { service } = await setup()
  const initial = { 'fake.note': 'yes' } as unknown as Record<string, boolean>
  expect(service.resolve(null, initial)).toEqual({ 'fake.note': false })
  expect(service.resolve(null, { 'fake.note': true })).toEqual({ 'fake.note': true })
})
