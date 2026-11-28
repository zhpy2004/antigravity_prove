import * as fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { GitError } from '../../src/main/git/run-git'
import {
  deleteBranchIfSafe,
  removeTreeNoFollow,
  removeWorktree
} from '../../src/main/git/safe-remove'
import type { WorktreeRecord } from '../../src/shared/git-types'
import { makeRepo, type TempRepo } from './git-helpers'

const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})
function tmp(): string {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), 'agy-sr-')))
  cleanups.push(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 3 }))
  return d
}
function repo(): TempRepo {
  const r = makeRepo()
  cleanups.push(r.cleanup)
  return r
}

describe('removeTreeNoFollow', () => {
  it('does not follow junctions', async () => {
    const root = tmp()
    const outside = join(root, 'outside')
    const wt = join(root, 'wt')
    fs.mkdirSync(outside)
    fs.writeFileSync(join(outside, 'keep.txt'), 'x')
    fs.mkdirSync(join(wt, 'src'), { recursive: true })
    fs.writeFileSync(join(wt, 'src', 'f.txt'), 'y')
    fs.symlinkSync(outside, join(wt, 'node_modules'), 'junction')
    await removeTreeNoFollow(wt)
    expect(fs.existsSync(wt)).toBe(false)
    expect(fs.readFileSync(join(outside, 'keep.txt'), 'utf8')).toBe('x')
  })

  it('does not follow a nested junction chain', async () => {
    const root = tmp()
    const outside = join(root, 'outside')
    fs.mkdirSync(join(outside, 'deep'), { recursive: true })
    fs.writeFileSync(join(outside, 'deep', 'keep.txt'), 'x')
    const wt = join(root, 'wt')
    fs.mkdirSync(join(wt, 'a', 'b'), { recursive: true })
    fs.symlinkSync(outside, join(wt, 'a', 'b', 'link'), 'junction')
    await removeTreeNoFollow(wt)
    expect(fs.existsSync(wt)).toBe(false)
    expect(fs.existsSync(join(outside, 'deep', 'keep.txt'))).toBe(true)
  })

  it('removes only the link when the target itself is a junction', async () => {
    const root = tmp()
    const outside = join(root, 'outside')
    fs.mkdirSync(outside)
    fs.writeFileSync(join(outside, 'keep.txt'), 'x')
    const link = join(root, 'link')
    fs.symlinkSync(outside, link, 'junction')
    await removeTreeNoFollow(link)
    expect(fs.existsSync(link)).toBe(false)
    expect(fs.existsSync(join(outside, 'keep.txt'))).toBe(true)
  })

  it('does not follow file symlinks', async (ctx) => {
    const root = tmp()
    const outside = join(root, 'outside.txt')
    fs.writeFileSync(outside, 'x')
    const wt = join(root, 'wt')
    fs.mkdirSync(wt)
    try {
      fs.symlinkSync(outside, join(wt, 'link.txt'), 'file')
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EPERM') {
        ctx.skip() // creating file symlinks needs Developer Mode / privilege on Windows
        return
      }
      throw e
    }
    await removeTreeNoFollow(wt)
    expect(fs.existsSync(wt)).toBe(false)
    expect(fs.readFileSync(outside, 'utf8')).toBe('x')
  })

  it('removes read-only files', async () => {
    const root = tmp()
    const wt = join(root, 'wt')
    fs.mkdirSync(wt)
    fs.writeFileSync(join(wt, 'ro.txt'), 'x', { mode: 0o444 })
    fs.chmodSync(join(wt, 'ro.txt'), 0o444)
    await removeTreeNoFollow(wt)
    expect(fs.existsSync(wt)).toBe(false)
  })

  it('ignores a missing directory', async () => {
    await expect(removeTreeNoFollow(join(tmp(), 'nope'))).resolves.toBeUndefined()
  })
})

describe('removeWorktree', () => {
  let r: TempRepo
  let rec: WorktreeRecord
  let roots: string[]
  beforeEach(() => {
    r = repo()
    const path = join(r.dir, '.agy', 'worktrees', 'x-a1b2')
    r.git('worktree', 'add', '-q', path, '-b', 'agy/x-a1b2')
    rec = {
      id: 'w1',
      path,
      cwd: path,
      originFolder: r.dir,
      repoRoot: r.dir,
      branch: 'agy/x-a1b2',
      sourceBranch: 'main',
      startRef: 'main',
      createdAt: 1,
      lastOpenedAt: 1,
      status: 'removing'
    }
    roots = [join(r.dir, '.agy', 'worktrees')]
  })

  it('removes a real worktree, leaving junction targets alone', async () => {
    const outside = tmp()
    fs.writeFileSync(join(outside, 'keep.txt'), 'x')
    fs.symlinkSync(outside, join(rec.path, 'node_modules'), 'junction')
    expect(await removeWorktree(rec, { allowedRoots: roots })).toBe('removed')
    expect(fs.existsSync(rec.path)).toBe(false)
    expect(r.git('worktree', 'list', '--porcelain')).not.toContain('x-a1b2')
    expect(fs.existsSync(join(outside, 'keep.txt'))).toBe(true)
  })

  it('returns busy when files cannot be removed, and leaves git registration intact', async () => {
    const err = Object.assign(new Error('busy'), { code: 'EBUSY' })
    const res = await removeWorktree(rec, {
      allowedRoots: roots,
      removeTree: () => Promise.reject(err)
    })
    expect(res).toBe('busy')
    expect(r.git('worktree', 'list', '--porcelain')).toContain('x-a1b2')
    // retry later succeeds
    expect(await removeWorktree(rec, { allowedRoots: roots })).toBe('removed')
  })

  it('rethrows unexpected filesystem errors', async () => {
    const err = Object.assign(new Error('weird'), { code: 'EIO' })
    await expect(
      removeWorktree(rec, { allowedRoots: roots, removeTree: () => Promise.reject(err) })
    ).rejects.toThrow('weird')
  })

  it('refuses a path outside the allowed roots', async () => {
    const other = tmp()
    fs.writeFileSync(join(other, 'keep.txt'), 'x')
    await expect(
      removeWorktree({ ...rec, path: other }, { allowedRoots: roots })
    ).rejects.toMatchObject({ code: 'denied' })
    expect(fs.existsSync(join(other, 'keep.txt'))).toBe(true)
  })

  it('refuses the repo root and the roots themselves', async () => {
    await expect(
      removeWorktree({ ...rec, path: r.dir }, { allowedRoots: [r.dir] })
    ).rejects.toBeInstanceOf(GitError)
    await expect(
      removeWorktree({ ...rec, path: roots[0] }, { allowedRoots: roots })
    ).rejects.toBeInstanceOf(GitError)
    expect(fs.existsSync(join(r.dir, 'a.txt'))).toBe(true)
  })

  it('refuses a .. escape', async () => {
    const sneaky = join(roots[0], '..', '..', 'a.txt')
    await expect(
      removeWorktree({ ...rec, path: sneaky }, { allowedRoots: roots })
    ).rejects.toMatchObject({
      code: 'denied'
    })
    expect(fs.existsSync(join(r.dir, 'a.txt'))).toBe(true)
  })

  it('refuses when the allowed root is itself a junction leading elsewhere', async () => {
    const elsewhere = tmp()
    fs.mkdirSync(join(elsewhere, 'victim'))
    fs.writeFileSync(join(elsewhere, 'victim', 'keep.txt'), 'x')
    const base = tmp()
    const wtRoot = join(base, '.agy', 'worktrees')
    fs.mkdirSync(join(base, '.agy'))
    fs.symlinkSync(elsewhere, wtRoot, 'junction')
    await expect(
      removeWorktree(
        { ...rec, repoRoot: base, path: join(wtRoot, 'victim') },
        { allowedRoots: [wtRoot] }
      )
    ).rejects.toMatchObject({ code: 'denied' })
    expect(fs.existsSync(join(elsewhere, 'victim', 'keep.txt'))).toBe(true)
  })

  it('returns nested when another worktree lives inside', async () => {
    const inner = join(rec.path, 'inner')
    r.git('worktree', 'add', '-q', inner, '-b', 'inner-branch')
    expect(await removeWorktree(rec, { allowedRoots: roots })).toBe('nested')
    expect(fs.existsSync(join(inner, 'a.txt'))).toBe(true)
  })
})

describe('deleteBranchIfSafe', () => {
  let r: TempRepo
  beforeEach(() => {
    r = repo()
    const remote = tmp()
    execFileSync('git', ['init', '-q', '--bare', remote], { windowsHide: true })
    r.git('remote', 'add', 'origin', remote)
    r.git('push', '-q', 'origin', 'main')
  })

  it('deletes a branch with no new commits', async () => {
    r.git('branch', 'feat')
    expect(await deleteBranchIfSafe(r.dir, 'feat')).toBe('deleted')
    expect(r.git('branch', '--list', 'feat')).toBe('')
  })

  it('keeps a branch with unpushed commits', async () => {
    r.git('checkout', '-q', '-b', 'feat')
    r.write('b.txt', 'b')
    r.git('add', '-A')
    r.git('commit', '-q', '-m', 'unpushed')
    r.git('checkout', '-q', 'main')
    expect(await deleteBranchIfSafe(r.dir, 'feat')).toBe('kept')
    expect(r.git('branch', '--list', 'feat')).toContain('feat')
  })

  it('keeps the default branch', async () => {
    r.git('checkout', '-q', '-b', 'other')
    expect(await deleteBranchIfSafe(r.dir, 'main')).toBe('kept')
  })

  it('keeps a branch checked out in another worktree', async () => {
    r.git('worktree', 'add', '-q', join(tmp(), 'wt'), '-b', 'feat')
    expect(await deleteBranchIfSafe(r.dir, 'feat')).toBe('kept')
    expect(r.git('branch', '--list', 'feat')).toContain('feat')
  })

  it('rejects flag-like branch names', async () => {
    await expect(deleteBranchIfSafe(r.dir, '-D')).rejects.toMatchObject({ code: 'denied' })
  })

  it('keeps a branch that does not exist', async () => {
    expect(await deleteBranchIfSafe(r.dir, 'ghost')).toBe('kept')
  })
})
