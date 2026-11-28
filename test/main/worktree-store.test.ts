import * as fs from 'node:fs'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { WorktreeStore } from '../../src/main/git/worktree'
import type { WorktreeRecord } from '../../src/shared/git-types'

let dir: string
let file: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'agy-wts-'))
  file = join(dir, 'sub', 'worktrees.json')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const rec = (o: Partial<WorktreeRecord> = {}): WorktreeRecord => ({
  id: 'w1',
  path: 'E:\\Repo\\.agy\\worktrees\\fix-a1b2',
  cwd: 'E:\\Repo\\.agy\\worktrees\\fix-a1b2',
  originFolder: 'E:\\Repo',
  repoRoot: 'E:\\Repo',
  branch: 'agy/fix-a1b2',
  sourceBranch: 'main',
  startRef: 'main',
  sessionId: 's1',
  createdAt: 1,
  lastOpenedAt: 1,
  status: 'ready',
  ...o
})

describe('WorktreeStore', () => {
  it('stores, patches and reloads records', () => {
    const s = new WorktreeStore(file)
    s.put(rec())
    s.patch('w1', { status: 'removing' })
    expect(s.byId('w1')?.status).toBe('removing')
    const again = new WorktreeStore(file)
    expect(again.all()).toHaveLength(1)
    expect(again.bySession('s1')?.id).toBe('w1')
    expect(again.byId('nope')).toBeUndefined()
  })

  it('byCwd compares normalized paths: case, separators, subdirectories', () => {
    const s = new WorktreeStore(file)
    s.put(rec())
    expect(s.byCwd('e:/repo/.agy/worktrees/FIX-a1b2')?.id).toBe('w1')
    expect(s.byCwd('/E:/Repo/.agy/worktrees/fix-a1b2/')?.id).toBe('w1')
    expect(s.byCwd('E:\\Repo\\.agy\\worktrees\\fix-a1b2\\src\\deep')?.id).toBe('w1')
    expect(s.byCwd('E:\\Repo\\.agy\\worktrees\\fix-a1b2-other')).toBeUndefined()
    expect(s.byCwd('E:\\Repo')).toBeUndefined()
  })

  it('writes through a tmp file and leaves none behind', () => {
    const s = new WorktreeStore(file)
    s.put(rec())
    expect(fs.existsSync(`${file}.tmp`)).toBe(false)
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).items).toHaveLength(1)
  })

  it('treats a corrupt file as empty without overwriting it', () => {
    fs.mkdirSync(join(dir, 'sub'))
    fs.writeFileSync(file, '{not json')
    const s = new WorktreeStore(file)
    expect(s.all()).toEqual([])
    expect(fs.readFileSync(file, 'utf8')).toBe('{not json')
  })

  it('keeps memory unchanged when the write fails', () => {
    const s = new WorktreeStore(file)
    fs.mkdirSync(join(dir, 'sub'))
    fs.mkdirSync(`${file}.tmp`) // writing the tmp file now fails
    expect(() => s.put(rec())).toThrow()
    expect(s.all()).toEqual([])
  })

  it('drops records with a missing or non-string field when loading', () => {
    fs.mkdirSync(join(dir, 'sub'))
    const bad = [
      rec({ id: 'a', cwd: undefined as unknown as string }),
      rec({ id: 'b', repoRoot: 5 as unknown as string }),
      rec({ id: 'c', status: 'weird' as unknown as 'ready' }),
      rec({ id: 'd', createdAt: 'x' as unknown as number })
    ]
    fs.writeFileSync(file, JSON.stringify({ version: 1, items: [...bad, rec({ id: 'ok' })] }))
    expect(new WorktreeStore(file).all().map((r) => r.id)).toEqual(['ok'])
  })

  it('byCwd returns the most specific match and skips removed records', () => {
    const s = new WorktreeStore(file)
    s.put(rec({ id: 'outer', path: 'E:/W/a', cwd: 'E:/W/a' }))
    s.put(rec({ id: 'inner', path: 'E:/W/a/b', cwd: 'E:/W/a/b' }))
    expect(s.byCwd('E:/W/a/b/x')?.id).toBe('inner')
    s.patch('inner', { status: 'removed' })
    expect(s.byCwd('E:/W/a/b/x')?.id).toBe('outer')
    expect(s.byCwd('E:/W/a/b/x', { includeRemoved: true })?.id).toBe('inner')
    expect(s.byCwd('E:/W/a/b/x', { includeRemoved: false })?.id).toBe('outer')
  })

  it('all() and byId() return copies', () => {
    const s = new WorktreeStore(file)
    s.put(rec())
    s.all()[0].status = 'failed'
    s.byId('w1')!.branch = 'zzz'
    expect(s.byId('w1')).toMatchObject({ status: 'ready', branch: 'agy/fix-a1b2' })
  })
})
