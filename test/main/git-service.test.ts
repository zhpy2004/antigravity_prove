import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GitService } from '../../src/main/git/git-service'
import { changesSummary } from '../../src/main/git/changes'
import type { WorktreeRecord } from '../../src/shared/git-types'
import { makeRepo, type TempRepo } from './git-helpers'

const cleanups: Array<() => void> = []
afterEach(() => {
  for (const c of cleanups.splice(0)) c()
})

function repo(): TempRepo {
  const r = makeRepo()
  cleanups.push(r.cleanup)
  return r
}

function tmpFile(): string {
  const d = mkdtempSync(join(tmpdir(), 'agy-gs-'))
  cleanups.push(() => rmSync(d, { recursive: true, force: true }))
  return join(d, 'session-git.json')
}

function service(
  file: string,
  extra: Partial<ConstructorParameters<typeof GitService>[0]> = {}
): {
  svc: GitService
  shell: { showItemInFolder: ReturnType<typeof vi.fn>; openPath: ReturnType<typeof vi.fn> }
} {
  const shell = { showItemInFolder: vi.fn(), openPath: vi.fn(async () => '') }
  return { svc: new GitService({ file, broadcast: () => {}, shell, ...extra }), shell }
}

describe('GitService', () => {
  it('compare choice is remembered per session', async () => {
    const r = repo()
    r.git('branch', 'feat2')
    const file = tmpFile()
    await service(file).svc.gitSetCompare('s1', 'feat2')

    const again = service(file).svc // fresh instance reads the file
    expect((await again.gitChanges('s1', r.dir)).base?.branch).toBe('feat2')
    expect((await again.gitChanges('s2', r.dir)).base?.branch).toBe('main')

    await again.gitSetCompare('s1', null)
    expect((await again.gitChanges('s1', r.dir)).base?.branch).toBe('main')
    expect(JSON.parse(readFileSync(file, 'utf8')).version).toBe(1)
  }, 30_000)

  it('worktree sessions use their source branch', async () => {
    const r = repo()
    r.git('branch', 'dev')
    const byCwd = vi.fn(() => ({ sourceBranch: 'dev' }) as WorktreeRecord)
    const { svc } = service(tmpFile(), { worktrees: { byCwd } })
    expect((await svc.gitChanges('s1', r.dir)).base?.branch).toBe('dev')
    expect(byCwd).toHaveBeenCalledWith(r.dir)
  })

  it('in-flight calls are shared', async () => {
    const r = repo()
    const spy = vi.fn(changesSummary)
    const { svc } = service(tmpFile(), { changesSummary: spy })
    const [a, b] = await Promise.all([svc.gitChanges('s1', r.dir), svc.gitChanges('s1', r.dir)])
    expect(a).toEqual(b)
    expect(spy).toHaveBeenCalledTimes(1)
    await svc.gitChanges('s1', r.dir) // not in flight any more: runs again
    expect(spy).toHaveBeenCalledTimes(2)
  })

  it('a vanished cwd reports not_repo', async () => {
    const gone = join(tmpdir(), 'agy-gs-does-not-exist-' + Date.now())
    const { svc } = service(tmpFile())
    expect((await svc.gitChanges('s1', gone)).repo).toEqual({ kind: 'not_repo' })
    expect(await svc.gitBranches(gone)).toEqual({ defaultBranch: null, local: [], remote: [] })
  })

  it('lists branches of a repo', async () => {
    const r = repo()
    r.git('branch', 'feat')
    const b = await service(tmpFile()).svc.gitBranches(r.dir)
    expect(b.local).toEqual(expect.arrayContaining(['main', 'feat']))
  })

  it('a corrupt file starts empty and is not overwritten until the next write', async () => {
    const r = repo()
    const file = tmpFile()
    writeFileSync(file, '{nope')
    const { svc } = service(file)
    expect((await svc.gitChanges('s1', r.dir)).base?.branch).toBe('main')
    expect(readFileSync(file, 'utf8')).toBe('{nope')
    await svc.gitSetCompare('s1', null)
    expect(JSON.parse(readFileSync(file, 'utf8')).sessions.s1).toEqual({ prs: [] })
  })

  it('revealPath and openPath only inside known folders', async () => {
    const r = repo()
    r.write('sub/a.txt', 'x')
    const { svc, shell } = service(tmpFile())
    const inside = join(r.dir, 'sub', 'a.txt')

    await expect(svc.revealPath(inside)).rejects.toMatchObject({ code: 'denied' }) // nothing noted yet
    svc.noteSession('s1', join(r.dir, 'sub')) // cwd is a subfolder; the repo root is allowed too

    await svc.revealPath(inside)
    expect(shell.showItemInFolder).toHaveBeenCalledWith(inside)
    await svc.revealPath(join(r.dir, 'a.txt')) // in the root, outside cwd
    await svc.revealPath(inside.toUpperCase()) // case-insensitive
    await svc.openPath(inside)
    expect(shell.openPath).toHaveBeenCalledWith(inside)

    for (const bad of [
      'C:\\Windows\\x',
      'a.txt',
      join(r.dir, 'sub', '..', '..', 'x'),
      r.dir + '-sibling\\a.txt',
      ''
    ]) {
      await expect(svc.revealPath(bad)).rejects.toMatchObject({ code: 'denied' })
      await expect(svc.openPath(bad)).rejects.toMatchObject({ code: 'denied' })
    }
    expect(shell.showItemInFolder).toHaveBeenCalledTimes(3)
    expect(shell.openPath).toHaveBeenCalledTimes(1)
  })

  it('openPath surfaces the shell error string', async () => {
    const r = repo()
    const { svc, shell } = service(tmpFile())
    svc.noteSession('s1', r.dir)
    shell.openPath.mockResolvedValueOnce('no app')
    await expect(svc.openPath(join(r.dir, 'a.txt'))).rejects.toMatchObject({ code: 'failed' })
  })

  it('renderer-supplied session ids cannot reach Object.prototype', async () => {
    const r = repo()
    const { svc } = service(tmpFile())
    for (const id of ['__proto__', 'constructor', 'toString']) {
      await svc.gitSetCompare(id, 'main')
      expect(({} as { compare?: string }).compare).toBeUndefined()
    }
    expect((await svc.gitChanges('__proto__', r.dir)).base?.branch).toBe('main')
    expect(({} as { compare?: string }).compare).toBeUndefined()
    for (const bad of ['', 42, null, undefined, {}]) {
      await expect(svc.gitChanges(bad as never, r.dir)).rejects.toMatchObject({ code: 'denied' })
      await expect(svc.gitSetCompare(bad as never, 'main')).rejects.toMatchObject({
        code: 'denied'
      })
    }
  })

  it('gitSetCompare validates the branch at set time', async () => {
    const r = repo()
    r.git('branch', 'feat')
    const { svc } = service(tmpFile())
    for (const bad of ['-foo', '--upload-pack=x', 'a..b', 42, {}]) {
      await expect(svc.gitSetCompare('s1', bad as never)).rejects.toBeDefined()
    }
    expect((await svc.gitChanges('s1', r.dir)).base?.branch).toBe('main') // nothing persisted
    await svc.gitSetCompare('s1', 'feat')
    await svc.gitSetCompare('s1', null)
    expect((await svc.gitChanges('s1', r.dir)).base?.branch).toBe('main')
  })

  it('checks and passes the same resolved path', async () => {
    const r = repo()
    r.write('sub/a.txt', 'x')
    const { svc, shell } = service(tmpFile())
    svc.noteSession('s1', r.dir)
    const drive = r.dir.slice(0, 2)
    const enc =
      '%' + drive.charCodeAt(0).toString(16) + drive.slice(1) + r.dir.slice(2) + '\\sub\\a.txt'
    for (const bad of [enc, '/sub/a.txt', '\\sub\\a.txt', drive + 'sub\\a.txt', 'sub/a.txt']) {
      await expect(svc.revealPath(bad)).rejects.toMatchObject({ code: 'denied' })
    }
    const fwd = r.dir.replace(/\\/g, '/') + '/sub/./x/../a.txt'
    await svc.revealPath(fwd)
    expect(shell.showItemInFolder).toHaveBeenLastCalledWith(join(r.dir, 'sub', 'a.txt'))
    await expect(svc.revealPath(r.dir + '\\sub\\..\\..\\x')).rejects.toMatchObject({
      code: 'denied'
    })
  })

  it('openPath reveals instead of launching executables', async () => {
    const r = repo()
    const { svc, shell } = service(tmpFile())
    svc.noteSession('s1', r.dir)
    for (const f of [
      'tool.exe',
      'RUN.BAT',
      'x.ps1',
      'a.lnk',
      'b.js',
      'a.chm',
      'x.exe.',
      'x.exe ',
      'x.exe. ',
      'x.bat:s'
    ]) {
      await svc.openPath(join(r.dir, f))
      expect(shell.showItemInFolder).toHaveBeenLastCalledWith(join(r.dir, f))
    }
    expect(shell.openPath).not.toHaveBeenCalled()
    await svc.openPath(join(r.dir, 'notes.txt'))
    expect(shell.openPath).toHaveBeenCalledWith(join(r.dir, 'notes.txt'))
  })

  it('gitDiff passes the request and compare choice through and shares in-flight calls', async () => {
    const r = repo()
    r.git('branch', 'feat2')
    const computeDiff = vi.fn(async () => ({
      repo: { kind: 'not_repo' as const },
      files: [],
      additions: 0,
      deletions: 0,
      dirty: false,
      patch: 'p'
    }))
    const { svc } = service(tmpFile(), { computeDiff })
    await svc.gitSetCompare('s1', 'feat2')
    const req = { scope: 'commit' as const, commit: 'abc', ignoreWhitespace: true }
    const [a, b] = await Promise.all([svc.gitDiff('s1', r.dir, req), svc.gitDiff('s1', r.dir, req)])
    expect(a).toBe(b)
    expect(computeDiff).toHaveBeenCalledTimes(1)
    expect(computeDiff).toHaveBeenCalledWith(r.dir, 'feat2', req)
    await svc.gitDiff('s1', r.dir, { scope: 'all' }) // different request: separate run
    expect(computeDiff).toHaveBeenCalledTimes(2)
  })

  it('an in-flight entry is cleared after a rejection', async () => {
    const changesSummary = vi
      .fn()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({
        repo: { kind: 'not_repo' },
        files: [],
        additions: 0,
        deletions: 0,
        dirty: false
      })
    const { svc } = service(tmpFile(), { changesSummary })
    await expect(svc.gitChanges('s1', 'C:\\x')).rejects.toThrow('boom')
    await expect(svc.gitChanges('s1', 'C:\\x')).resolves.toMatchObject({ dirty: false })
    expect(changesSummary).toHaveBeenCalledTimes(2)
  })
})
