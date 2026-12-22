import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AppSettingsStore } from '../../src/main/app-settings'
import { DEFAULT_SETTINGS, mergeSettings, normalizeSettings } from '../../src/shared/app-settings'

const file = (): string => join(mkdtempSync(join(tmpdir(), 'appset-')), 'app-settings.json')

test('a missing file gives the defaults', () => {
  expect(new AppSettingsStore(file()).get()).toEqual(DEFAULT_SETTINGS)
  expect(DEFAULT_SETTINGS).toEqual({
    lang: 'system',
    theme: 'system',
    newSession: {},
    notifications: { permission: true, ask: true, turnEnd: true },
    diff: { layout: 'unified', hideWhitespace: false, wordHighlight: true, paneWidth: 560 },
    git: { branchPrefix: 'agy', worktreeRoot: null, worktreeByRepo: {} },
    closeToTray: true,
    appearance: { look: 'sky', pet: true, petCoat: 'purple' },
    plugins: {}
  })
})

test('retired transcript preference is ignored without disturbing model preferences', () => {
  const old = { defaultView: 'verbose', newSession: { thought_level: 'high', model: 'm' } }
  expect(normalizeSettings(old)).toEqual({ ...DEFAULT_SETTINGS, newSession: old.newSession })
})

test('plugins default to {}, keep only valid ids with boolean values, and merge per key', () => {
  expect(normalizeSettings({}).plugins).toEqual({})
  expect(normalizeSettings({ plugins: 'x' }).plugins).toEqual({})
  expect(normalizeSettings({ plugins: ['fake'] }).plugins).toEqual({})
  expect(
    normalizeSettings({ plugins: { 'Bad-Id': { enabled: false }, fake: { enabled: 'x' } } }).plugins
  ).toEqual({})
  expect(
    normalizeSettings({ plugins: { fake: { enabled: false }, other: null, third: 3 } }).plugins
  ).toEqual({ fake: { enabled: false } })
  const a = mergeSettings(DEFAULT_SETTINGS, { plugins: { fake: { enabled: false } } })
  const b = mergeSettings(a, { plugins: { other: { enabled: true } } })
  expect(b.plugins).toEqual({ fake: { enabled: false }, other: { enabled: true } })
  expect(mergeSettings(b, { plugins: { fake: { enabled: true } } }).plugins).toEqual({
    fake: { enabled: true },
    other: { enabled: true }
  })
  expect(mergeSettings(b, { theme: 'dark' }).plugins).toEqual(b.plugins)
})

test('a settings file from before the plugins field still loads', () => {
  const f = file()
  writeFileSync(f, JSON.stringify({ version: 1, settings: { lang: 'en' } }), 'utf8')
  const s = new AppSettingsStore(f).get()
  expect(s.lang).toBe('en')
  expect(s.plugins).toEqual({})
})

test('closeToTray defaults on, falls back when not a boolean, and can be switched off', () => {
  expect(normalizeSettings({}).closeToTray).toBe(true)
  expect(normalizeSettings({ closeToTray: 'no' }).closeToTray).toBe(true)
  expect(normalizeSettings({ closeToTray: false }).closeToTray).toBe(false)
  expect(mergeSettings(DEFAULT_SETTINGS, { closeToTray: false }).closeToTray).toBe(false)
})

test('appearance defaults, falls back per field and merges shallowly', () => {
  expect(normalizeSettings({}).appearance).toEqual({
    look: 'sky',
    pet: true,
    petCoat: 'purple'
  })
  expect(normalizeSettings({ appearance: { petCoat: 'black' } }).appearance.petCoat).toBe('black')
  expect(normalizeSettings({ appearance: { petCoat: 'orange' } }).appearance.petCoat).toBe('purple')
  expect(normalizeSettings({ appearance: { look: 'x' } }).appearance).toEqual({
    look: 'sky',
    pet: true,
    petCoat: 'purple'
  })
  const merged = mergeSettings(DEFAULT_SETTINGS, { appearance: { look: 'plain' } })
  expect(merged.appearance).toEqual({ look: 'plain', pet: true, petCoat: 'purple' })
})

test('a starfield switched off before styles existed becomes the plain style', () => {
  expect(normalizeSettings({ appearance: { starfield: false } }).appearance.look).toBe('plain')
  expect(normalizeSettings({ appearance: { starfield: true } }).appearance.look).toBe('sky')
  expect(normalizeSettings({ appearance: { starfield: false, look: 'sky' } }).appearance.look).toBe(
    'sky'
  )
})

test('patch merges nested groups field by field and survives a reopen', () => {
  const f = file()
  const a = new AppSettingsStore(f)
  a.patch({ notifications: { ask: false } as never })
  a.patch({ newSession: { model: 'claude-sonnet-4-6' } })
  a.patch({ newSession: { mode: 'plan' }, theme: 'dark' })
  const b = new AppSettingsStore(f).get()
  expect(b.notifications).toEqual({ permission: true, ask: false, turnEnd: true })
  expect(b.newSession).toEqual({ model: 'claude-sonnet-4-6', mode: 'plan' })
  expect(b.theme).toBe('dark')
})

test('a corrupt settings file gives the defaults; saving afterwards works', () => {
  const f = file()
  writeFileSync(f, '{oops', 'utf8')
  const s = new AppSettingsStore(f)
  expect(s.get()).toEqual(DEFAULT_SETTINGS)
  s.patch({ lang: 'zh' })
  expect(JSON.parse(readFileSync(f, 'utf8')).settings.lang).toBe('zh')
})

test('unknown values in the file fall back to defaults per field', () => {
  const f = file()
  writeFileSync(f, JSON.stringify({ version: 1, settings: { lang: 'fr', theme: 'dark' } }), 'utf8')
  const s = new AppSettingsStore(f).get()
  expect(s.lang).toBe('system')
  expect(s.theme).toBe('dark')
})

test('a missing diff group gives defaults; patching diff changes only the given field', () => {
  const f = file()
  writeFileSync(f, JSON.stringify({ settings: { lang: 'en' } }), 'utf8')
  const a = new AppSettingsStore(f)
  expect(a.get().diff).toEqual(DEFAULT_SETTINGS.diff)
  a.patch({ diff: { layout: 'split' } as never })
  expect(new AppSettingsStore(f).get().diff).toEqual({ ...DEFAULT_SETTINGS.diff, layout: 'split' })
  a.patch({ diff: { paneWidth: 100 } as never })
  expect(a.get().diff.paneWidth).toBe(560)
})

test('git settings: defaults, validation and nested merge', () => {
  const f = file()
  writeFileSync(
    f,
    JSON.stringify({
      settings: {
        git: {
          branchPrefix: 'bad prefix!',
          worktreeRoot: 42,
          worktreeByRepo: { a: { on: true, source: 'dev' }, b: { on: 'yes' }, c: 7 }
        }
      }
    }),
    'utf8'
  )
  const a = new AppSettingsStore(f)
  expect(a.get().git).toEqual({
    branchPrefix: 'agy',
    worktreeRoot: null,
    worktreeByRepo: { a: { on: true, source: 'dev' } }
  })
  a.patch({ git: { branchPrefix: 'feat' } as never })
  expect(a.get().git.branchPrefix).toBe('feat')
  expect(a.get().git.worktreeByRepo).toEqual({ a: { on: true, source: 'dev' } })
  a.patch({ git: { worktreeByRepo: { z: { on: false } } } as never })
  expect(a.get().git.worktreeByRepo).toEqual({ a: { on: true, source: 'dev' }, z: { on: false } })
  expect(a.get().git.branchPrefix).toBe('feat')
  a.patch({ git: { worktreeRoot: 'D:\\wt' } as never })
  expect(new AppSettingsStore(f).get().git.worktreeRoot).toBe('D:\\wt')
})

test('lastCatalog is optional, normalized, and survives reopen without changing DEFAULT_SETTINGS', () => {
  expect('lastCatalog' in DEFAULT_SETTINGS).toBe(false)
  expect(
    normalizeSettings({ lastCatalog: { configOptions: 'bad', fetchedAt: 1 } }).lastCatalog
  ).toBeUndefined()
  expect(
    normalizeSettings({ lastCatalog: { configOptions: [], fetchedAt: 'nope' } }).lastCatalog
  ).toBeUndefined()

  const f = file()
  const a = new AppSettingsStore(f)
  const catalog = {
    configOptions: [
      {
        id: 'model',
        name: 'Model',
        currentValue: 'gemini-3.8-flash',
        options: [{ value: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', description: 'Fast' }]
      },
      { id: 'bad', name: 123, currentValue: 'x', options: [] }
    ],
    tier: { name: 'Pro', id: 'g1-pro' },
    commands: [{ name: 'compact', description: 'Compact' }, { name: 1 }],
    fetchedAt: 1700000000000
  }
  a.patch({ lastCatalog: catalog as never })
  expect(new AppSettingsStore(f).get().lastCatalog).toEqual({
    configOptions: [
      {
        id: 'model',
        name: 'Model',
        currentValue: 'gemini-3.8-flash',
        options: [{ value: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', description: 'Fast' }]
      }
    ],
    tier: { name: 'Pro', id: 'g1-pro' },
    commands: [{ name: 'compact', description: 'Compact' }],
    fetchedAt: 1700000000000
  })
})

test('newSession accepts arbitrary non-empty string keys, sanitizes invalid entries, and stays backward-compatible', () => {
  const f = file()
  writeFileSync(
    f,
    JSON.stringify({
      version: 1,
      settings: {
        newSession: {
          model: 'gemini-4-hydrogen',
          speed: 'fast',
          reasoning_budget: '16k',
          '': 'ignored',
          '   ': 'ignored',
          empty: '',
          blank: '   ',
          num: 42,
          obj: { a: 1 }
        }
      }
    }),
    'utf8'
  )
  const store = new AppSettingsStore(f)
  expect(store.get().newSession).toEqual({
    model: 'gemini-4-hydrogen',
    speed: 'fast',
    reasoning_budget: '16k'
  })

  // Prototype-polluting keys and non-objects are ignored.
  const protoRaw = JSON.parse(
    '{"newSession":{"__proto__":"bad","constructor":"bad","prototype":"bad","mode":"plan"," speed ":"fast"}}'
  )
  expect(normalizeSettings(protoRaw).newSession).toEqual({ mode: 'plan', speed: 'fast' })
  expect(normalizeSettings({ newSession: ['a', 'b'] }).newSession).toEqual({})

  // Patching merges extra keys alongside known keys, and empty value clears a key.
  store.patch({ newSession: { thought_level: 'max', speed: 'standard' } })
  expect(new AppSettingsStore(f).get().newSession).toEqual({
    model: 'gemini-4-hydrogen',
    thought_level: 'max',
    speed: 'standard',
    reasoning_budget: '16k'
  })
  store.patch({ newSession: { reasoning_budget: '' } })
  expect(new AppSettingsStore(f).get().newSession).toEqual({
    model: 'gemini-4-hydrogen',
    thought_level: 'max',
    speed: 'standard'
  })

  // Older 3-key settings files continue to load cleanly.
  const oldFile = file()
  writeFileSync(
    oldFile,
    JSON.stringify({
      version: 1,
      settings: { newSession: { model: 'm1', thought_level: 'high', mode: 'auto' } }
    }),
    'utf8'
  )
  expect(new AppSettingsStore(oldFile).get().newSession).toEqual({
    model: 'm1',
    thought_level: 'high',
    mode: 'auto'
  })
})

test('lastSeenAgyVersion is optional, normalized, and survives reopen without changing DEFAULT_SETTINGS', () => {
  expect('lastSeenAgyVersion' in DEFAULT_SETTINGS).toBe(false)
  expect(normalizeSettings({ lastSeenAgyVersion: '' }).lastSeenAgyVersion).toBeUndefined()
  expect(normalizeSettings({ lastSeenAgyVersion: '   ' }).lastSeenAgyVersion).toBeUndefined()
  expect(normalizeSettings({ lastSeenAgyVersion: 123 }).lastSeenAgyVersion).toBeUndefined()
  expect(normalizeSettings({ lastSeenAgyVersion: ' 1.6.1 ' }).lastSeenAgyVersion).toBe('1.6.1')

  const f = file()
  const a = new AppSettingsStore(f)
  a.patch({ lastSeenAgyVersion: '1.6.1' })
  expect(new AppSettingsStore(f).get().lastSeenAgyVersion).toBe('1.6.1')
})

test('lastQuota and quotaProbeSessionId are optional, sanitized, persisted, and clearable via undefined', () => {
  expect('lastQuota' in DEFAULT_SETTINGS).toBe(false)
  expect('quotaProbeSessionId' in DEFAULT_SETTINGS).toBe(false)

  const validData = {
    groups: [
      {
        name: 'Gemini Models',
        buckets: [
          { id: 'gemini-weekly', name: 'Weekly', window: 'weekly', remaining_fraction: 0.5 }
        ]
      }
    ]
  }
  expect(
    normalizeSettings({ lastQuota: { data: {}, text: '', fetchedAt: 100 } }).lastQuota
  ).toBeUndefined()
  expect(
    normalizeSettings({ lastQuota: { data: validData, text: 42, fetchedAt: 100 } }).lastQuota
  ).toBeUndefined()
  expect(
    normalizeSettings({ lastQuota: { data: validData, text: 'ok', fetchedAt: Number.NaN } })
      .lastQuota
  ).toBeUndefined()
  expect(normalizeSettings({ quotaProbeSessionId: '' }).quotaProbeSessionId).toBeUndefined()
  expect(
    normalizeSettings({ quotaProbeSessionId: 'bad id with spaces' }).quotaProbeSessionId
  ).toBeUndefined()
  expect(normalizeSettings({ quotaProbeSessionId: '../evil' }).quotaProbeSessionId).toBeUndefined()
  expect(
    normalizeSettings({ quotaProbeSessionId: 'a'.repeat(129) }).quotaProbeSessionId
  ).toBeUndefined()
  expect(normalizeSettings({ quotaProbeSessionId: '  abc-123_DEF.4  ' }).quotaProbeSessionId).toBe(
    'abc-123_DEF.4'
  )

  const f = file()
  const a = new AppSettingsStore(f)
  a.patch({
    lastQuota: {
      data: validData,
      text: 'Gemini Models\tWeekly\t50%\n',
      fetchedAt: 1_700_000_000_000
    },
    quotaProbeSessionId: 'util-session-1'
  })
  const reloaded = new AppSettingsStore(f).get()
  expect(reloaded.lastQuota).toEqual({
    data: validData,
    text: 'Gemini Models\tWeekly\t50%\n',
    fetchedAt: 1_700_000_000_000
  })
  expect(reloaded.quotaProbeSessionId).toBe('util-session-1')

  // Explicit undefined clears persisted values.
  a.patch({ lastQuota: undefined, quotaProbeSessionId: undefined })
  const cleared = new AppSettingsStore(f).get()
  expect(cleared.lastQuota).toBeUndefined()
  expect(cleared.quotaProbeSessionId).toBeUndefined()

  // Extra untrusted fields on lastQuota.data are stripped and text is stripped of ANSI + bounded to 64 KB.
  const dirty = normalizeSettings({
    lastQuota: {
      data: {
        description: 'Quota summary',
        extra: 'should-drop',
        groups: [
          {
            name: 'Gemini Models',
            description: 'Models within this group: Gemini 3.8 Flash',
            bogus: 123,
            buckets: [
              {
                id: 'gemini-weekly',
                name: 'Weekly',
                window: 'weekly',
                description: '7d limit',
                remaining_fraction: 0.4,
                reset_time: '2026-12-27T08:53:45Z',
                injected: true
              }
            ]
          }
        ]
      },
      text: '\u001b[31m' + 'x'.repeat(70_000),
      fetchedAt: 5_000
    }
  }).lastQuota
  expect(dirty?.data).toEqual({
    description: 'Quota summary',
    groups: [
      {
        name: 'Gemini Models',
        description: 'Models within this group: Gemini 3.8 Flash',
        buckets: [
          {
            id: 'gemini-weekly',
            name: 'Weekly',
            window: 'weekly',
            description: '7d limit',
            remaining_fraction: 0.4,
            reset_time: '2026-12-27T08:53:45Z'
          }
        ]
      }
    ]
  })
  expect(dirty?.text).toHaveLength(64 * 1024)
  expect(dirty?.text).not.toContain('\u001b')
})
