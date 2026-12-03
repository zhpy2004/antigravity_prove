import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SessionFeatureStore } from '../../src/main/plugins/session-features'

const dirs: string[] = []
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), 'session-features-'))
  dirs.push(d)
  return d
}
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

describe('SessionFeatureStore', () => {
  test('values written with set are read back by a new instance', () => {
    const file = join(tmp(), 'session-features.json')
    const a = new SessionFeatureStore(file)
    expect(a.get('s1')).toBeUndefined()
    a.set('s1', { 'fake.note': true })
    a.set('s2', { 'fake.note': false })
    const b = new SessionFeatureStore(file)
    expect(b.get('s1')).toEqual({ 'fake.note': true })
    expect(b.get('s2')).toEqual({ 'fake.note': false })
    expect(b.get('s3')).toBeUndefined()
  })

  test('get returns a copy', () => {
    const store = new SessionFeatureStore(join(tmp(), 'f.json'))
    store.set('s1', { 'fake.note': true })
    store.get('s1')!['fake.note'] = false
    expect(store.get('s1')).toEqual({ 'fake.note': true })
  })

  test('a corrupt file reads as empty and set overwrites it', () => {
    const file = join(tmp(), 'session-features.json')
    writeFileSync(file, '{not json', 'utf8')
    const store = new SessionFeatureStore(file)
    expect(store.get('s1')).toBeUndefined()
    store.set('s1', { 'fake.note': true })
    expect(new SessionFeatureStore(file).get('s1')).toEqual({ 'fake.note': true })
  })

  test('entries with an unexpected shape are ignored, non-boolean values dropped', () => {
    const file = join(tmp(), 'session-features.json')
    writeFileSync(
      file,
      JSON.stringify({ version: 1, sessions: { s1: 'yes', s2: { a: 1, b: true } } }),
      'utf8'
    )
    const store = new SessionFeatureStore(file)
    expect(store.get('s1')).toBeUndefined()
    expect(store.get('s2')).toEqual({ b: true })
  })
})
