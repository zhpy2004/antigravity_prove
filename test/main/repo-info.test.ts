import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { __setExec } from '../../src/main/git/run-git'
import { defaultBranch, listBranches, repoState, resolveBase } from '../../src/main/git/repo-info'
import { normalizeCwd } from '../../src/shared/paths'
import { makeRepo, type TempRepo } from './git-helpers'
vi.setConfig({ testTimeout: 60_000 })

const repos: TempRepo[] = []
const dirs: string[] = []
function repo(o?: { commits?: number }): TempRepo {
  const r = makeRepo(o)
  repos.push(r)
  return r
}
afterEach(() => {
  for (const r of repos.splice(0)) r.cleanup()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

const same = (a: string, b: string): boolean =>
  normalizeCwd(a).toLowerCase() === normalizeCwd(b).toLowerCase()

describe('repoState', () => {
  it('not a repo', async () => {
    const d = realpathSync.native(mkdtempSync(join(tmpdir(), 'agy-plain-')))
    dirs.push(d)
    expect(await repoState(d)).toEqual({ kind: 'not_repo' })
    expect(await repoState(join(d, 'missing'))).toEqual({ kind: 'not_repo' })
  })

  it('a bare repo is not_repo', async () => {
    const d = realpathSync.native(mkdtempSync(join(tmpdir(), 'agy-bare-')))
    dirs.push(d)
    execFileSync('git', ['init', '-q', '--bare'], { cwd: d, windowsHide: true })
    expect(await repoState(d)).toEqual({ kind: 'not_repo' })
  })

  it('rethrows real git failures instead of calling them not_repo', async () => {
    __setExec((cmd, args, _o, cb) => {
      if (args[0] === '--version') cb(null, 'git version 2.47.1\n', '')
      else
        cb(
          Object.assign(new Error('x'), { code: 128 }),
          '',
          'fatal: detected dubious ownership in repository'
        )
      return undefined
    })
    try {
      await expect(repoState(tmpdir())).rejects.toMatchObject({
        code: 'failed',
        stderr: expect.stringContaining('dubious ownership')
      })
    } finally {
      __setExec(null)
    }
  })

  it('repo with a branch', async () => {
    const r = repo()
    const s = await repoState(r.dir)
    expect(s.kind).toBe('repo')
    if (s.kind !== 'repo') return
    expect(s.branch).toBe('main')
    expect(same(s.root, r.dir)).toBe(true)
    expect(same(s.commonDir, join(r.dir, '.git'))).toBe(true)
    expect(s.head).toBe(r.git('rev-parse', 'HEAD').trim())
  })

  it('reports the root from a subfolder', async () => {
    const r = repo()
    r.write('sub/x.txt', 'x')
    const s = await repoState(join(r.dir, 'sub'))
    expect(s.kind === 'repo' && same(s.root, r.dir)).toBe(true)
  })

  it('empty repo', async () => {
    const r = repo({ commits: 0 })
    const s = await repoState(r.dir)
    expect(s).toMatchObject({ kind: 'repo', head: null, branch: 'main' })
    const base = await resolveBase(r.dir, null)
    expect(base.unknown).toBe(true)
    expect(base.mergeBase).toBeNull()
  })

  it('detached HEAD', async () => {
    const r = repo({ commits: 2 })
    r.git('checkout', '-q', '--detach')
    const s = await repoState(r.dir)
    expect(s).toMatchObject({ kind: 'repo', branch: null })
    expect(s.kind === 'repo' && s.head).toBeTruthy()
  })
})

describe('defaultBranch', () => {
  it('follows origin/HEAD', async () => {
    const r = repo()
    r.git('update-ref', 'refs/remotes/origin/trunk', 'HEAD')
    r.git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk')
    expect(await defaultBranch(r.dir)).toBe('trunk')
  })

  it('falls back to main, then master, then null', async () => {
    const r = repo()
    expect(await defaultBranch(r.dir)).toBe('main')
    r.git('branch', '-m', 'master')
    expect(await defaultBranch(r.dir)).toBe('master')
    r.git('branch', '-m', 'dev')
    expect(await defaultBranch(r.dir)).toBeNull()
  })
})

describe('resolveBase', () => {
  it('prefers origin over the local branch', async () => {
    const r = repo()
    r.git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    const base = await resolveBase(r.dir, null)
    expect(base).toMatchObject({
      branch: 'main',
      ref: 'origin/main',
      unknown: false,
      isDefault: true
    })
  })

  it('uses the local branch when there is no origin', async () => {
    const r = repo()
    r.git('checkout', '-q', '-b', 'feat')
    const base = await resolveBase(r.dir, 'main')
    expect(base).toMatchObject({ branch: 'main', ref: 'main', ahead: 0, behind: 0, unknown: false })
    expect(base.mergeBase).toBe(r.git('rev-parse', 'main').trim())
  })

  it('counts ahead and behind', async () => {
    const r = repo()
    const fork = r.git('rev-parse', 'HEAD').trim()
    // origin/main gets one commit HEAD does not have
    r.write('o.txt', 'o')
    r.git('add', '-A')
    r.git('commit', '-q', '-m', 'origin-side')
    r.git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    r.git('reset', '-q', '--hard', fork)
    // HEAD gets two commits origin/main does not have
    for (const n of ['1', '2']) {
      r.write(`h${n}.txt`, n)
      r.git('add', '-A')
      r.git('commit', '-q', '-m', `head-${n}`)
    }
    const base = await resolveBase(r.dir, 'main')
    expect(base.ref).toBe('origin/main')
    expect(base.ahead).toBe(2)
    expect(base.behind).toBe(1)
    expect(base.mergeBase).toBe(fork)
  })

  it('is unknown for a branch that does not exist, and rejects flag-like names', async () => {
    const r = repo()
    expect(await resolveBase(r.dir, 'nope')).toMatchObject({
      branch: 'nope',
      unknown: true,
      mergeBase: null
    })
    await expect(resolveBase(r.dir, '--help')).rejects.toMatchObject({ code: 'denied' })
  })
})

describe('listBranches', () => {
  it('lists local and origin/* branches, never origin/HEAD', async () => {
    const r = repo()
    r.git('branch', 'feat')
    r.git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    r.git('update-ref', 'refs/remotes/origin/dev', 'HEAD')
    r.git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main')
    expect(await listBranches(r.dir)).toEqual({
      defaultBranch: 'main',
      local: ['feat', 'main'],
      remote: ['origin/dev', 'origin/main']
    })
  })
})
