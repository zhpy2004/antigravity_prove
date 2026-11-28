import * as fs from 'node:fs'
import * as fsp from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, parse } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { runGitWrite } from '../../src/main/git/run-git'
import {
  deleteBranchIfSafe,
  removeTreeNoFollow,
  removeWorktree
} from '../../src/main/git/safe-remove'
import type { WorktreeRecord } from '../../src/shared/git-types'
import { makeRepo, type TempRepo } from './git-helpers'
vi.setConfig({ testTimeout: 60_000 })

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

  it('aborts with EBUSY when a directory is swapped for a link mid-walk', async () => {
    const root = tmp()
    const outside = join(root, 'outside')
    fs.mkdirSync(outside)
    fs.writeFileSync(join(outside, 'keep.txt'), 'x')
    const wt = join(root, 'wt')
    fs.mkdirSync(join(wt, 'sub'), { recursive: true })
    fs.writeFileSync(join(wt, 'sub', 'f.txt'), 'y')
    let swapped = false
    const f = {
      ...fsp,
      // right after `sub` is listed, replace it with a junction to the outside folder
      readdir: (async (p: string) => {
        const names = await fsp.readdir(p)
        if (!swapped && p === join(wt, 'sub')) {
          swapped = true
          fs.rmSync(join(wt, 'sub'), { recursive: true })
          fs.symlinkSync(outside, join(wt, 'sub'), 'junction')
        }
        return names
      }) as typeof fsp.readdir
    }
    await expect(removeTreeNoFollow(wt, f)).rejects.toMatchObject({ code: 'EBUSY' })
    expect(fs.readFileSync(join(outside, 'keep.txt'), 'utf8')).toBe('x')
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

  it('refuses the repo root (reached through its parent as allowed root)', async () => {
    await expect(
      removeWorktree({ ...rec, path: r.dir }, { allowedRoots: [dirname(r.dir)] })
    ).rejects.toThrow(/repository root/)
    expect(fs.existsSync(join(r.dir, 'a.txt'))).toBe(true)
  })

  it('refuses the allowed root itself', async () => {
    await expect(
      removeWorktree({ ...rec, path: roots[0] }, { allowedRoots: roots })
    ).rejects.toMatchObject({ code: 'denied' })
  })

  it('refuses a path that contains the repo root', async () => {
    const parent = dirname(r.dir)
    await expect(
      removeWorktree({ ...rec, path: parent }, { allowedRoots: [dirname(parent)] })
    ).rejects.toThrow(/repository root/)
    expect(fs.existsSync(join(r.dir, 'a.txt'))).toBe(true)
  })

  it('refuses a path inside the main checkout outside .agy/worktrees', async () => {
    fs.mkdirSync(join(r.dir, 'src'))
    fs.writeFileSync(join(r.dir, 'src', 'keep.txt'), 'x')
    await expect(
      removeWorktree({ ...rec, path: join(r.dir, 'src') }, { allowedRoots: [dirname(r.dir)] })
    ).rejects.toThrow(/main checkout/)
    expect(fs.existsSync(join(r.dir, 'src', 'keep.txt'))).toBe(true)
  })

  it('ignores an allowed root that is a drive root', async () => {
    fs.mkdirSync(join(r.dir, 'src'))
    await expect(
      removeWorktree({ ...rec, path: join(r.dir, 'src') }, { allowedRoots: [parse(r.dir).root] })
    ).rejects.toThrow(/outside allowed roots/)
    expect(fs.existsSync(join(r.dir, 'src'))).toBe(true)
  })

  it('returns busy without deleting when git cannot list worktrees', async () => {
    const broken = tmp() // not a repository: `git worktree list` fails
    const p2 = join(broken, '.agy', 'worktrees', 'z')
    fs.mkdirSync(p2, { recursive: true })
    fs.writeFileSync(join(p2, 'f.txt'), 'x')
    const res = await removeWorktree(
      { ...rec, repoRoot: broken, path: p2 },
      { allowedRoots: [join(broken, '.agy', 'worktrees')] }
    )
    expect(res).toBe('busy')
    expect(fs.existsSync(join(p2, 'f.txt'))).toBe(true)
  })

  it('refuses when a middle component is a link', async () => {
    const elsewhere = tmp()
    fs.mkdirSync(join(elsewhere, 'victim'))
    fs.writeFileSync(join(elsewhere, 'victim', 'keep.txt'), 'x')
    fs.symlinkSync(elsewhere, join(roots[0], 'mid'), 'junction')
    await expect(
      removeWorktree({ ...rec, path: join(roots[0], 'mid', 'victim') }, { allowedRoots: roots })
    ).rejects.toThrow(/is a link/)
    expect(fs.existsSync(join(elsewhere, 'victim', 'keep.txt'))).toBe(true)
  })

  it('allows a root reached through a link above it', async () => {
    const viaLink = join(tmp(), 'link')
    fs.symlinkSync(r.dir, viaLink, 'junction')
    const wtRoot = join(viaLink, '.agy', 'worktrees')
    const res = await removeWorktree(
      { ...rec, path: join(wtRoot, 'x-a1b2') },
      { allowedRoots: [wtRoot] }
    )
    expect(res).toBe('removed')
    expect(fs.existsSync(rec.path)).toBe(false)
    expect(r.git('worktree', 'list', '--porcelain')).not.toContain('x-a1b2')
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

function commitOn(r: TempRepo, file: string): void {
  r.write(file, file)
  r.git('add', '-A')
  r.git('commit', '-q', '-m', file)
}

/** A write that records the call instead of running `git branch -d`. */
function spyWrite(): { calls: string[][]; write: typeof runGitWrite } {
  const calls: string[][] = []
  const write = (async (_cwd: string, _op: string, args: string[]) => {
    calls.push(args)
    return ''
  }) as unknown as typeof runGitWrite
  return { calls, write }
}

describe('deleteBranchIfSafe', () => {
  let r: TempRepo
  beforeEach(() => {
    r = repo()
    const remote = tmp()
    execFileSync('git', ['init', '-q', '--bare', remote], { windowsHide: true })
    r.git('remote', 'add', 'origin', remote)
    r.git('push', '-q', 'origin', 'main')
  })

  it('runs branch -d with hooks switched off when given an empty hooks dir', async () => {
    fs.mkdirSync(join(r.dir, '.git', 'hooks'), { recursive: true })
    fs.writeFileSync(
      join(r.dir, '.git', 'hooks', 'reference-transaction'),
      '#!/bin/sh\necho ran >> "$(git rev-parse --git-common-dir)/REF_HOOK_RAN"\n'
    )
    r.git('config', 'core.hooksPath', join(r.dir, '.git', 'hooks'))
    const marker = join(r.dir, '.git', 'REF_HOOK_RAN')
    r.git('branch', 'ctl') // control
    expect(fs.existsSync(marker)).toBe(true)
    r.git('branch', 'feat')
    fs.rmSync(marker)
    const empty = tmp()
    expect(await deleteBranchIfSafe(r.dir, 'feat', { emptyHooksDir: empty })).toBe('deleted')
    expect(fs.existsSync(marker)).toBe(false)
  })

  it('deletes a branch with no new commits', async () => {
    r.git('branch', 'feat')
    expect(await deleteBranchIfSafe(r.dir, 'feat')).toBe('deleted')
    expect(r.git('branch', '--list', 'feat')).toBe('')
  })

  it('keeps a branch whose commits exist nowhere else, even though git -d would allow it', async () => {
    r.git('checkout', '-q', '-b', 'feat')
    commitOn(r, 'b.txt')
    r.git('checkout', '-q', '--detach', 'feat') // HEAD contains feat, so `branch -d` would succeed
    const spy = spyWrite()
    expect(await deleteBranchIfSafe(r.dir, 'feat', { write: spy.write })).toBe('kept')
    expect(spy.calls).toEqual([])
    expect(r.git('branch', '--list', 'feat')).toContain('feat')
  })

  it('keeps the default branch without trying to delete it', async () => {
    r.git('checkout', '-q', '-b', 'other')
    const spy = spyWrite()
    expect(await deleteBranchIfSafe(r.dir, 'main', { write: spy.write })).toBe('kept')
    expect(spy.calls).toEqual([])
  })

  it('keeps a branch checked out in another worktree without trying to delete it', async () => {
    r.git('worktree', 'add', '-q', join(tmp(), 'wt'), '-b', 'feat')
    const spy = spyWrite()
    expect(await deleteBranchIfSafe(r.dir, 'feat', { write: spy.write })).toBe('kept')
    expect(spy.calls).toEqual([])
  })

  it('rejects flag-like branch names', async () => {
    await expect(deleteBranchIfSafe(r.dir, '-D')).rejects.toMatchObject({ code: 'denied' })
  })

  it('keeps a branch that does not exist', async () => {
    expect(await deleteBranchIfSafe(r.dir, 'ghost')).toBe('kept')
  })
})

describe('deleteBranchIfSafe without a remote', () => {
  it('deletes a branch whose commits are all on main, keeps one with its own commit', async () => {
    const r = repo()
    r.git('branch', 'same')
    r.git('checkout', '-q', '-b', 'own')
    commitOn(r, 'b.txt')
    r.git('checkout', '-q', '--detach', 'own')
    expect(await deleteBranchIfSafe(r.dir, 'same')).toBe('deleted')
    expect(await deleteBranchIfSafe(r.dir, 'own')).toBe('kept')
    expect(r.git('branch', '--list', 'own')).toContain('own')
  })
})
