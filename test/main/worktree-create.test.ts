import * as fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { copyWorktreeInclude, createWorktree, WorktreeStore } from '../../src/main/git/worktree'
import type { WorktreeStep } from '../../src/shared/git-types'
import { WorktreeService } from '../../src/main/git/worktree-service'
import type { HostBroadcast } from '../../src/shared/ipc-contract'
import { makeRepo, type TempRepo } from './git-helpers'

// Real git on Windows: a create runs a dozen processes, which is slow under a loaded suite.
vi.setConfig({ testTimeout: 60_000 })

const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})
function tmp(): string {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), 'agy-wc-')))
  cleanups.push(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 3 }))
  return d
}
function repo(o: { commits?: number } = {}): TempRepo {
  const r = makeRepo(o)
  cleanups.push(r.cleanup)
  return r
}

function setup(r: TempRepo, over: Partial<Parameters<typeof createWorktree>[0]> = {}) {
  const dir = tmp()
  const store = new WorktreeStore(join(dir, 'worktrees.json'))
  const emptyHooksDir = join(dir, 'empty-hooks')
  fs.mkdirSync(emptyHooksDir)
  const steps: WorktreeStep[] = []
  const opts = {
    folder: r.dir,
    sourceBranch: 'main',
    firstMessage: 'Fix the login bug',
    branchPrefix: 'agy',
    worktreeRoot: null,
    emptyHooksDir,
    store,
    signal: new AbortController().signal,
    onStep: (s: WorktreeStep) => steps.push(s),
    rand: () => 'abcd',
    ...over
  } satisfies Parameters<typeof createWorktree>[0]
  return { opts, store, steps, dir }
}

const branchExists = (r: TempRepo, b: string): boolean => {
  try {
    r.git('rev-parse', '--verify', '--quiet', `refs/heads/${b}`)
    return true
  } catch {
    return false
  }
}

describe('createWorktree', () => {
  it('creates a worktree from the source branch', async () => {
    const r = repo()
    r.git('checkout', '-q', '-b', 'other')
    r.write('b.txt', 'other\n')
    r.git('add', '-A')
    r.git('commit', '-q', '-m', 'other')
    const { opts, store, steps } = setup(r)
    const rec = await createWorktree(opts)
    expect(rec.branch).toBe('agy/fix-the-login-bug-abcd')
    expect(rec.status).toBe('ready')
    expect(store.byId(rec.id)?.status).toBe('ready')
    expect(rec.path).toBe(join(r.dir, '.agy', 'worktrees', 'fix-the-login-bug-abcd'))
    expect(steps).toEqual(['check', 'exclude', 'add', 'checkout', 'include', 'done'])
    const head = execFileSync('git', ['-C', rec.path, 'rev-parse', 'HEAD'], {
      encoding: 'utf8'
    }).trim()
    expect(head).toBe(r.git('rev-parse', 'main').trim())
    expect(fs.existsSync(join(rec.path, 'a.txt'))).toBe(true)
    expect(fs.existsSync(join(rec.path, 'b.txt'))).toBe(false) // other's file is not there
    expect(r.git('branch', '--show-current').trim()).toBe('other') // main checkout untouched
    const st = execFileSync('git', ['-C', rec.path, 'status', '--short'], { encoding: 'utf8' })
    expect(st.trim()).toBe('')
  })

  it('starts from origin/<source> when it exists', async () => {
    const r = repo()
    r.write('a.txt', 'remote\n')
    r.git('commit', '-q', '-am', 'remote work')
    r.git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    r.git('reset', '-q', '--hard', 'HEAD~1')
    const { opts } = setup(r)
    const rec = await createWorktree(opts)
    expect(rec.startRef).toBe('origin/main')
    const head = execFileSync('git', ['-C', rec.path, 'rev-parse', 'HEAD'], {
      encoding: 'utf8'
    }).trim()
    expect(head).toBe(r.git('rev-parse', 'refs/remotes/origin/main').trim())
    // no upstream is set on the new branch
    expect(() => r.git('rev-parse', '--abbrev-ref', `${rec.branch}@{upstream}`)).toThrow()
  })

  it('skips post-checkout hooks', async () => {
    const r = repo()
    fs.mkdirSync(join(r.dir, '.git', 'hooks'), { recursive: true })
    fs.writeFileSync(
      join(r.dir, '.git', 'hooks', 'post-checkout'),
      '#!/bin/sh\necho ran > HOOK_RAN\n'
    )
    // A global core.hooksPath would hide the repo's hooks: pin them for this repo.
    r.git('config', 'core.hooksPath', join(r.dir, '.git', 'hooks'))
    const { opts } = setup(r)
    const rec = await createWorktree(opts)
    expect(fs.existsSync(join(rec.path, 'HOOK_RAN'))).toBe(false)
    // control: the same hook does run for a plain `git worktree add`
    const ctl = join(tmp(), 'ctl')
    r.git('worktree', 'add', '-q', '-b', 'ctl', ctl)
    expect(fs.existsSync(join(ctl, 'HOOK_RAN'))).toBe(true)
  })

  it('skips reference-transaction hooks while adding the branch', async () => {
    const r = repo()
    fs.mkdirSync(join(r.dir, '.git', 'hooks'), { recursive: true })
    fs.writeFileSync(
      join(r.dir, '.git', 'hooks', 'reference-transaction'),
      '#!/bin/sh\necho ran >> "$(git rev-parse --git-common-dir)/REF_HOOK_RAN"\n'
    )
    r.git('config', 'core.hooksPath', join(r.dir, '.git', 'hooks'))
    const marker = join(r.dir, '.git', 'REF_HOOK_RAN')
    r.git('branch', 'ctl-branch') // control: the hook runs for a plain ref update
    expect(fs.existsSync(marker)).toBe(true)
    fs.rmSync(marker)
    const { opts } = setup(r)
    await createWorktree(opts)
    expect(fs.existsSync(marker)).toBe(false)
  })

  it('writes .agy/ to info/exclude once and leaves .gitignore alone', async () => {
    const r = repo()
    r.write('.gitignore', 'node_modules\n')
    r.git('add', '-A')
    r.git('commit', '-q', '-m', 'ignore')
    const { opts } = setup(r)
    await createWorktree(opts)
    await createWorktree({ ...opts, rand: () => 'ef01' })
    const exclude = fs.readFileSync(join(r.dir, '.git', 'info', 'exclude'), 'utf8')
    expect(exclude.split(/\r?\n/).filter((l) => l === '.agy/')).toHaveLength(1)
    expect(fs.readFileSync(join(r.dir, '.gitignore'), 'utf8')).toBe('node_modules\n')
    expect(r.git('status', '--short').trim()).toBe('')
  })

  it('records the allowed root the worktree was created under', async () => {
    const r = repo()
    const rec = await createWorktree(setup(r).opts)
    expect(rec.allowedRoot).toBe(join(r.dir, '.agy', 'worktrees'))
  })

  it('appends on a new line when exclude has no trailing newline', async () => {
    const r = repo()
    fs.mkdirSync(join(r.dir, '.git', 'info'), { recursive: true })
    fs.writeFileSync(join(r.dir, '.git', 'info', 'exclude'), '*.log')
    await createWorktree(setup(r).opts)
    expect(fs.readFileSync(join(r.dir, '.git', 'info', 'exclude'), 'utf8')).toBe('*.log\n.agy/\n')
  })

  it('uses a custom root without touching info/exclude', async () => {
    const r = repo()
    const root = tmp()
    const { opts, steps } = setup(r, { worktreeRoot: root })
    const rec = await createWorktree(opts)
    expect(rec.path).toBe(join(root, basename(r.dir), 'fix-the-login-bug-abcd'))
    expect(rec.allowedRoot).toBe(join(root, basename(r.dir)))
    expect(fs.existsSync(join(rec.path, 'a.txt'))).toBe(true)
    expect(steps).toContain('exclude')
    const exclude = join(r.dir, '.git', 'info', 'exclude')
    expect(!fs.existsSync(exclude) || !fs.readFileSync(exclude, 'utf8').includes('.agy/')).toBe(
      true
    )
  })

  it('refuses a custom root inside the repository', async () => {
    const r = repo()
    const { opts } = setup(r, { worktreeRoot: join(r.dir, 'sub') })
    await expect(createWorktree(opts)).rejects.toThrow()
    expect(fs.existsSync(join(r.dir, 'sub'))).toBe(false)
  })

  it('subfolder cwd', async () => {
    const r = repo()
    r.write('packages/app/index.ts', 'x\n')
    r.git('add', '-A')
    r.git('commit', '-q', '-m', 'app')
    const folder = join(r.dir, 'packages', 'app')
    const { opts } = setup(r, { folder })
    const rec = await createWorktree(opts)
    expect(rec.cwd).toBe(join(rec.path, 'packages', 'app'))
    expect(rec.originFolder).toBe(folder)
    expect(fs.existsSync(join(rec.cwd, 'index.ts'))).toBe(true)
  })

  it('name collisions retry', async () => {
    const r = repo()
    r.git('branch', 'agy/fix-the-login-bug-aaaa')
    const seq = ['aaaa', 'bbbb']
    const { opts } = setup(r, { rand: () => seq.shift() ?? 'zzzz' })
    const rec = await createWorktree(opts)
    expect(rec.branch).toBe('agy/fix-the-login-bug-bbbb')
  })

  it('a taken directory also forces a new name; gives up after 5 tries', async () => {
    const r = repo()
    fs.mkdirSync(join(r.dir, '.agy', 'worktrees', 'fix-the-login-bug-aaaa'), { recursive: true })
    const seq = ['aaaa', 'cccc']
    const rec = await createWorktree(setup(r, { rand: () => seq.shift() ?? 'zzzz' }).opts)
    expect(rec.branch).toBe('agy/fix-the-login-bug-cccc')
    const { opts, store } = setup(r, { rand: () => 'aaaa' })
    await expect(createWorktree(opts)).rejects.toThrow(/free worktree name/)
    expect(store.all()).toHaveLength(0)
  })

  it('cancel cleans up', async () => {
    const r = repo()
    const ctl = new AbortController()
    const { opts, store } = setup(r, {
      signal: ctl.signal,
      onStep: (s) => {
        if (s === 'add') ctl.abort()
      }
    })
    await expect(createWorktree(opts)).rejects.toMatchObject({ code: 'cancelled' })
    expect(fs.existsSync(join(r.dir, '.agy', 'worktrees', 'fix-the-login-bug-abcd'))).toBe(false)
    expect(branchExists(r, 'agy/fix-the-login-bug-abcd')).toBe(false)
    expect(store.all().map((x) => x.status)).toEqual(['failed'])
  })

  it('a cancel after the worktree exists removes the directory and the branch', async () => {
    const r = repo()
    const ctl = new AbortController()
    const { opts, store } = setup(r, {
      signal: ctl.signal,
      onStep: (s) => {
        if (s === 'include') ctl.abort()
      }
    })
    await expect(createWorktree(opts)).rejects.toMatchObject({ code: 'cancelled' })
    expect(fs.existsSync(join(r.dir, '.agy', 'worktrees', 'fix-the-login-bug-abcd'))).toBe(false)
    expect(branchExists(r, 'agy/fix-the-login-bug-abcd')).toBe(false)
    expect(r.git('worktree', 'list', '--porcelain')).not.toContain('fix-the-login-bug')
    expect(store.all().map((x) => x.status)).toEqual(['failed'])
  })

  it('failure cleans up', async () => {
    const r = repo()
    const { opts, store } = setup(r, { sourceBranch: 'nope' })
    await expect(createWorktree(opts)).rejects.toThrow(/does not exist/)
    expect(store.all().map((x) => x.status)).toEqual(['failed'])
    expect(fs.existsSync(join(r.dir, '.agy', 'worktrees'))).toBe(false)
    expect(branchExists(r, 'agy/fix-the-login-bug-abcd')).toBe(false)
  })

  it('rejects flag-like branch names and non-repos', async () => {
    const r = repo()
    await expect(createWorktree(setup(r, { sourceBranch: '--force' }).opts)).rejects.toThrow()
    await expect(createWorktree(setup(r, { branchPrefix: '-x' }).opts)).rejects.toThrow()
    await expect(createWorktree(setup(r, { folder: tmp() }).opts)).rejects.toThrow()
  })

  /** main has c1+c2 and origin/main = c2, but HEAD sits on `feature` at c1 (does not contain c2). */
  function behindRepo(): TempRepo {
    const r = repo({ commits: 2 })
    r.git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    r.git('checkout', '-q', '-b', 'feature', 'HEAD~1')
    return r
  }
  const wtOf = (r: TempRepo, slug = 'fix-the-login-bug-abcd'): string =>
    join(r.dir, '.agy', 'worktrees', slug)

  it('removes the branch on cancel even when HEAD does not contain the start commit', async () => {
    const r = behindRepo()
    const ctl = new AbortController()
    const { opts, store } = setup(r, {
      signal: ctl.signal,
      onStep: (s) => {
        if (s === 'checkout') ctl.abort()
      }
    })
    await expect(createWorktree(opts)).rejects.toMatchObject({ code: 'cancelled' })
    expect(fs.existsSync(wtOf(r))).toBe(false)
    expect(r.git('worktree', 'list', '--porcelain')).not.toContain('fix-the-login-bug')
    expect(branchExists(r, 'agy/fix-the-login-bug-abcd')).toBe(false)
    expect(store.all().map((x) => x.status)).toEqual(['failed'])
  })

  it('keeps a branch that moved on, and says so', async () => {
    const r = behindRepo()
    const ctl = new AbortController()
    const { opts } = setup(r, {
      signal: ctl.signal,
      onStep: (s) => {
        if (s === 'checkout') {
          // someone commits on the new branch before the cancel lands
          execFileSync('git', ['-C', wtOf(r), 'commit', '--allow-empty', '-q', '-m', 'new work'], {
            windowsHide: true
          })
          ctl.abort()
        }
      }
    })
    await expect(createWorktree(opts)).rejects.toThrow(/was kept/)
    expect(fs.existsSync(wtOf(r))).toBe(false)
    expect(branchExists(r, 'agy/fix-the-login-bug-abcd')).toBe(true)
  })

  it('cleans up a failure after the worktree was added (folder missing on the source branch)', async () => {
    const r = behindRepo()
    const folder = join(r.dir, 'only-here')
    fs.mkdirSync(folder)
    const { opts, store } = setup(r, { folder })
    await expect(createWorktree(opts)).rejects.toThrow(/doesn't exist on the source branch/)
    expect(fs.existsSync(wtOf(r))).toBe(false)
    expect(r.git('worktree', 'list', '--porcelain')).not.toContain('fix-the-login-bug')
    expect(branchExists(r, 'agy/fix-the-login-bug-abcd')).toBe(false)
    expect(store.all().map((x) => x.status)).toEqual(['failed'])
  })

  it('a cancel in the middle of the .worktreeinclude copy cleans up', async () => {
    const r = repo()
    r.write('.gitignore', 'out/\n')
    r.write('.worktreeinclude', 'out/*\n')
    r.git('add', '-A')
    r.git('commit', '-q', '-m', 'cfg')
    for (const n of ['1', '2', '3']) r.write(`out/${n}.bin`, 'x')
    const ctl = new AbortController()
    const { opts, store } = setup(r, { signal: ctl.signal, onFile: () => ctl.abort() })
    await expect(createWorktree(opts)).rejects.toMatchObject({ code: 'cancelled' })
    expect(fs.existsSync(wtOf(r))).toBe(false)
    expect(branchExists(r, 'agy/fix-the-login-bug-abcd')).toBe(false)
    expect(store.all().map((x) => x.status)).toEqual(['failed'])
  })

  it('copies .worktreeinclude files during creation', async () => {
    const r = repo()
    r.write('.gitignore', '.env\nsecrets/\n')
    r.write('.worktreeinclude', '.env\nsecrets/*.json\n')
    r.git('add', '-A')
    r.git('commit', '-q', '-m', 'cfg')
    r.write('.env', 'KEY=1\n')
    r.write('secrets/a.json', '{}')
    const { opts } = setup(r)
    const rec = await createWorktree(opts)
    expect(fs.readFileSync(join(rec.path, '.env'), 'utf8')).toBe('KEY=1\n')
    expect(fs.existsSync(join(rec.path, 'secrets', 'a.json'))).toBe(true)
  })
})

describe('copyWorktreeInclude', () => {
  function dest(): string {
    const d = tmp()
    return d
  }

  it('copies only files that match .worktreeinclude and are ignored', async () => {
    const r = repo()
    r.write('.gitignore', '.env\nsecrets/\n')
    r.write('.worktreeinclude', '.env\nsecrets/*.json\n*.txt\n')
    r.git('add', '-A')
    r.git('commit', '-q', '-m', 'cfg')
    r.write('.env', 'KEY=1\n')
    r.write('secrets/a.json', '{"a":1}')
    r.write('secrets/b.md', 'no') // ignored, but not in the include list
    r.write('notes.txt', 'matches include, not ignored')
    const d = dest()
    const res = await copyWorktreeInclude(r.dir, d)
    expect(res).toEqual({ copied: 2, truncated: false })
    expect(fs.readFileSync(join(d, '.env'), 'utf8')).toBe('KEY=1\n')
    expect(fs.readFileSync(join(d, 'secrets', 'a.json'), 'utf8')).toBe('{"a":1}')
    expect(fs.existsSync(join(d, 'notes.txt'))).toBe(false)
    expect(fs.existsSync(join(d, 'secrets', 'b.md'))).toBe(false)
  })

  it('does nothing without a .worktreeinclude, and never copies tracked files', async () => {
    const r = repo()
    const d = dest()
    expect(await copyWorktreeInclude(r.dir, d)).toEqual({ copied: 0, truncated: false })
    r.write('.worktreeinclude', 'a.txt\n')
    expect(await copyWorktreeInclude(r.dir, d)).toEqual({ copied: 0, truncated: false })
    expect(fs.readdirSync(d)).toEqual([])
  })

  it('does not copy through junctions', async () => {
    const r = repo()
    const outside = tmp()
    fs.writeFileSync(join(outside, 'x.json'), 'secret')
    r.write('.gitignore', 'linked\n.env\n')
    r.write('.worktreeinclude', 'linked/*.json\n.env\n')
    r.git('add', '-A')
    r.git('commit', '-q', '-m', 'cfg')
    fs.symlinkSync(outside, join(r.dir, 'linked'), 'junction')
    r.write('.env', 'ok')
    const d = dest()
    const res = await copyWorktreeInclude(r.dir, d)
    expect(fs.existsSync(join(d, 'linked'))).toBe(false)
    expect(res.copied).toBe(1)
  })

  it('does not write through a link in the destination, and never overwrites', async () => {
    const r = repo()
    const outside = tmp()
    r.write('.gitignore', 'secrets/\n.env\n')
    r.write('.worktreeinclude', 'secrets/*.json\n.env\n')
    r.git('add', '-A')
    r.git('commit', '-q', '-m', 'cfg')
    r.write('secrets/a.json', 'new')
    r.write('.env', 'new')
    const d = dest()
    fs.symlinkSync(outside, join(d, 'secrets'), 'junction')
    fs.writeFileSync(join(d, '.env'), 'old')
    const res = await copyWorktreeInclude(r.dir, d)
    expect(res.copied).toBe(0)
    expect(fs.readdirSync(outside)).toEqual([])
    expect(fs.readFileSync(join(d, '.env'), 'utf8')).toBe('old')
  })

  it('stops when the signal is aborted', async () => {
    const r = repo()
    r.write('.gitignore', 'out/\n')
    r.write('.worktreeinclude', 'out/*\n')
    r.git('add', '-A')
    r.git('commit', '-q', '-m', 'cfg')
    for (const n of ['1', '2', '3']) r.write(`out/${n}.bin`, 'x')
    const d = dest()
    await expect(
      copyWorktreeInclude(r.dir, d, undefined, AbortSignal.abort())
    ).rejects.toMatchObject({ code: 'cancelled' })
    const ctl = new AbortController()
    await expect(
      copyWorktreeInclude(r.dir, d, undefined, ctl.signal, () => ctl.abort())
    ).rejects.toMatchObject({ code: 'cancelled' })
    expect(fs.readdirSync(join(d, 'out'))).toHaveLength(1)
  })

  it('stops at the file limit and reports truncated', async () => {
    const r = repo()
    r.write('.gitignore', 'out/\n')
    r.write('.worktreeinclude', 'out/*\n')
    r.git('add', '-A')
    r.git('commit', '-q', '-m', 'cfg')
    for (const n of ['1', '2', '3']) r.write(`out/${n}.bin`, 'x')
    const d = dest()
    expect(await copyWorktreeInclude(r.dir, d, { files: 2, bytes: 1000 })).toEqual({
      copied: 2,
      truncated: true
    })
    expect(fs.readdirSync(join(d, 'out'))).toHaveLength(2)
  })

  it('stops at the byte limit and reports truncated', async () => {
    const r = repo()
    r.write('.gitignore', 'out/\n')
    r.write('.worktreeinclude', 'out/*\n')
    r.git('add', '-A')
    r.git('commit', '-q', '-m', 'cfg')
    r.write('out/a.bin', '1234')
    r.write('out/b.bin', '1234')
    const d = dest()
    expect(await copyWorktreeInclude(r.dir, d, { files: 10, bytes: 6 })).toEqual({
      copied: 1,
      truncated: true
    })
  })
})

describe('WorktreeService', () => {
  function svc(r: TempRepo) {
    const dir = tmp()
    const store = new WorktreeStore(join(dir, 'worktrees.json'))
    const events: HostBroadcast[] = []
    const service = new WorktreeService({
      store,
      settings: () => ({ branchPrefix: 'agy', worktreeRoot: null }),
      emptyHooksDir: join(dir, 'empty-hooks'),
      broadcast: (e) => events.push(e)
    })
    return { service, store, events, folder: r.dir }
  }

  it('shares an ordinary project but isolates a fork of a managed worktree at the parent branch', async () => {
    const { service, store, folder } = svc(repo())
    expect(await service.forkFolder('p', folder, 'Regular')).toBe(folder)
    const parent = await service.createWorktree({
      folder,
      sourceBranch: 'main',
      firstMessage: 'Parent'
    })
    await service.attachWorktreeSession(parent.id, 'p')
    fs.writeFileSync(join(parent.cwd, 'uncommitted.txt'), 'parent only')
    const child = await service.forkFolder('p', parent.cwd, 'Alternative')
    expect(child).not.toBe(parent.cwd)
    expect(store.byCwd(child)?.sourceBranch).toBe(store.byId(parent.id)?.branch)
    expect(fs.existsSync(join(child, 'uncommitted.txt'))).toBe(false)
    expect(fs.readFileSync(join(parent.cwd, 'uncommitted.txt'), 'utf8')).toBe('parent only')
    service.touch(child, Date.now(), 'c')
    expect(store.bySession('c')?.cwd).toBe(child)
  })
  it('creates, broadcasts progress, attaches the session and touches lastOpenedAt', async () => {
    const r = repo()
    const { service, store, events, folder } = svc(r)
    const res = await service.createWorktree({
      folder,
      sourceBranch: 'main',
      firstMessage: 'Add dark mode'
    })
    const rec = store.byId(res.id)!
    expect(res.cwd).toBe(rec.cwd)
    expect(rec.status).toBe('ready')
    const w = events.filter((e) => e.type === 'worktree')
    expect(w.map((e) => (e.type === 'worktree' ? `${e.state}:${e.step}` : ''))).toEqual([
      'running:check',
      'running:exclude',
      'running:add',
      'running:checkout',
      'running:include',
      'done:done'
    ])
    await service.attachWorktreeSession(res.id, 'sess-1')
    expect(store.bySession('sess-1')?.id).toBe(res.id)
    service.touch(res.cwd, 12345)
    expect(store.byId(res.id)?.lastOpenedAt).toBe(12345)
    await expect(service.attachWorktreeSession('nope', 's')).rejects.toThrow()
  })

  it('uses the renderer request id for the record and every broadcast', async () => {
    const r = repo()
    const { service, store, events, folder } = svc(r)
    const res = await service.createWorktree({
      folder,
      sourceBranch: 'main',
      firstMessage: 'x',
      requestId: 'req-12345678'
    })
    expect(res.id).toBe('req-12345678')
    expect(store.byId('req-12345678')?.status).toBe('ready')
    expect(events.every((e) => e.type === 'worktree' && e.id === 'req-12345678')).toBe(true)
    for (const requestId of ['short', 'has space 123456', '../../../etc/passwd', 'a'.repeat(65)])
      await expect(
        service.createWorktree({ folder, sourceBranch: 'main', firstMessage: 'x', requestId })
      ).rejects.toThrow(/invalid request id/)
    await expect(
      service.createWorktree({
        folder,
        sourceBranch: 'main',
        firstMessage: 'x',
        requestId: 'req-12345678'
      })
    ).rejects.toThrow(/already in use/)
  })

  it('a cancel that arrives before the create registered still stops it', async () => {
    const r = repo()
    const { service, store, folder } = svc(r)
    const p = service.createWorktree({
      folder,
      sourceBranch: 'main',
      firstMessage: 'x',
      requestId: 'req-87654321'
    })
    void service.cancelWorktree('req-87654321') // right after the call, before its first await resolves
    await expect(p).rejects.toMatchObject({ code: 'cancelled' })
    expect(store.all().filter((x) => x.status === 'ready')).toEqual([])
    const early = svc(r)
    await early.service.cancelWorktree('req-11112222') // before the create is even called
    await expect(
      early.service.createWorktree({
        folder,
        sourceBranch: 'main',
        firstMessage: 'x',
        requestId: 'req-11112222'
      })
    ).rejects.toMatchObject({ code: 'cancelled' })
  })

  it('reports a failure and rejects invalid input', async () => {
    const r = repo()
    const { service, events, folder } = svc(r)
    await expect(
      service.createWorktree({ folder, sourceBranch: 'nope', firstMessage: 'x' })
    ).rejects.toThrow(/does not exist/)
    const last = events[events.length - 1]
    expect(last).toMatchObject({ type: 'worktree', state: 'failed' })
    await expect(
      service.createWorktree({ folder: '', sourceBranch: 'main', firstMessage: 'x' })
    ).rejects.toThrow()
    const info = await service.repoInfo(folder)
    expect(info.repo.kind).toBe('repo')
    expect(info.branches?.local).toContain('main')
    expect((await service.repoInfo(tmp())).branches).toBeNull()
  })

  it('cancelWorktree during a running step broadcasts cancelled and cleans up', async () => {
    const r = repo()
    const { service, store, events, folder } = svc(r)
    const deps = (service as unknown as { d: { broadcast: (e: HostBroadcast) => void } }).d
    const inner = deps.broadcast
    deps.broadcast = (e) => {
      inner(e)
      // Cancel while `git worktree add` is running.
      if (e.type === 'worktree' && e.step === 'add' && e.state === 'running')
        setTimeout(() => void service.cancelWorktree(e.id), 20)
    }
    await expect(
      service.createWorktree({ folder, sourceBranch: 'main', firstMessage: 'Slow one' })
    ).rejects.toMatchObject({ code: 'cancelled' })
    expect(events[events.length - 1]).toMatchObject({ type: 'worktree', state: 'cancelled' })
    expect(store.all().map((x) => x.status)).toEqual(['failed'])
    const root = join(r.dir, '.agy', 'worktrees')
    expect(fs.existsSync(root) ? fs.readdirSync(root) : []).toEqual([])
    expect(r.git('worktree', 'list', '--porcelain')).not.toContain('slow-one')
    expect(r.git('branch', '--list', 'agy/*').trim()).toBe('')
  })
})
