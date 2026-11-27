import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AppSettingsStore } from '../../src/main/app-settings'
import { DEFAULT_SETTINGS } from '../../src/shared/app-settings'

const file = (): string => join(mkdtempSync(join(tmpdir(), 'appset-')), 'app-settings.json')

test('a missing file gives the defaults', () => {
  expect(new AppSettingsStore(file()).get()).toEqual(DEFAULT_SETTINGS)
  expect(DEFAULT_SETTINGS).toEqual({
    lang: 'system',
    theme: 'system',
    defaultView: 'normal',
    newSession: {},
    notifications: { permission: true, ask: true, turnEnd: true }
  })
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

test('a corrupt settings file is kept and defaults are used', () => {
  const f = file()
  writeFileSync(f, '{oops', 'utf8')
  const s = new AppSettingsStore(f)
  expect(s.get()).toEqual(DEFAULT_SETTINGS)
  expect(readFileSync(f, 'utf8')).toBe('{oops')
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
