import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PromptQueue } from '../../src/main/queue'
import { assertJsonStoreContract } from './json-store-contract'

let dir: string
let file: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'queue-'))
  file = join(dir, 'queue.json')
})

test('survives a restart: a new instance loads the same items in order', () => {
  const q = new PromptQueue(file)
  q.load()
  const a = q.enqueue('s1', 'first 中文')
  const b = q.enqueue('s1', 'second')
  const q2 = new PromptQueue(file)
  q2.load()
  expect(q2.list('s1')).toEqual([a, b])
  expect(a.text).toBe('first 中文')
})

test('move reorders within the session and persists', () => {
  const q = new PromptQueue(file)
  q.load()
  const a = q.enqueue('s1', 'a')
  const other = q.enqueue('s2', 'x')
  const b = q.enqueue('s1', 'b')
  q.move(b.id, 0)
  expect(q.list('s1').map((i) => i.id)).toEqual([b.id, a.id])
  const q2 = new PromptQueue(file)
  q2.load()
  expect(q2.list('s1').map((i) => i.id)).toEqual([b.id, a.id])
  expect(q2.list('s2')).toEqual([other])
})

test('shift returns and removes the head; sessions are independent', () => {
  const q = new PromptQueue(file)
  q.load()
  const a = q.enqueue('s1', 'a')
  q.enqueue('s2', 'x')
  const b = q.enqueue('s1', 'b')
  expect(q.shift('s1')).toEqual(a)
  expect(q.list('s1')).toEqual([b])
  expect(q.list('s2').map((i) => i.text)).toEqual(['x'])
  expect(q.shift('s3')).toBeUndefined()
})

test('edit and remove', () => {
  const q = new PromptQueue(file)
  q.load()
  const a = q.enqueue('s1', 'a')
  q.edit(a.id, 'A!')
  expect(q.list('s1')[0].text).toBe('A!')
  q.remove(a.id)
  expect(q.list('s1')).toEqual([])
  expect(() => q.edit('nope', 'x')).toThrow()
})

test('corrupt file: load does not throw, starts empty, keeps a backup', () => {
  writeFileSync(file, '{not json', 'utf8')
  const q = new PromptQueue(file)
  expect(() => q.load()).not.toThrow()
  expect(q.list('s1')).toEqual([])
  expect(readdirSync(dir).some((f) => f.startsWith('queue.json.corrupt-'))).toBe(true)
})

test('missing file loads as empty', () => {
  const q = new PromptQueue(file)
  q.load()
  expect(q.list('s1')).toEqual([])
})

test('atomic write leaves no .tmp behind', () => {
  const q = new PromptQueue(file)
  q.load()
  q.enqueue('s1', 'a')
  expect(existsSync(file)).toBe(true)
  expect(existsSync(file + '.tmp')).toBe(false)
  expect(readdirSync(dir).sort()).toEqual(['queue.json'])
})

assertJsonStoreContract('PromptQueue', {
  fileName: 'queue.json',
  create: (filePath, io) => new PromptQueue(filePath, io),
  load: (q) => q.load(),
  writeSample: (q) => {
    q.enqueue('s1', 'sample')
  },
  readCount: (q) => q.list('s1').length,
  writePrototypeKey: (q, key) => {
    q.enqueue(key, 'value')
  }
})
