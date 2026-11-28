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

  it('openPath opens only allowlisted viewing types and reveals everything else (R24)', async () => {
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
      'x.bat:s',
      'run.sh',
      'a.py',
      'a.pyw',
      'a.pl',
      'a.rb',
      'x.settingcontent-ms',
      'm.docm',
      'Makefile',
      'noext',
      'a.txt.',
      'a.txt:s'
    ]) {
      await svc.openPath(join(r.dir, f))
      expect(shell.showItemInFolder).toHaveBeenLastCalledWith(join(r.dir, f))
    }
    expect(shell.openPath).not.toHaveBeenCalled()
    for (const f of ['notes.txt', 'README.MD', 'pic.PNG', 'doc.pdf', 'd.json']) {
      shell.openPath.mockClear()
      await svc.openPath(join(r.dir, f))
      expect(shell.openPath).toHaveBeenCalledWith(join(r.dir, f))
    }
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

  it('once a session folder is noted, changes, diff, pr and compare refuse any other folder', async () => {
    const mine = repo()
    const other = repo()
    const stub = {
      repo: { kind: 'not_repo' as const },
      files: [],
      additions: 0,
      deletions: 0,
      dirty: false,
      patch: ''
    }
    const changesSummary = vi.fn(async () => stub)
    const computeDiff = vi.fn(async () => stub)
    const { svc } = service(tmpFile(), { changesSummary, computeDiff })
    // Not noted yet: nothing to compare with.
    await expect(svc.gitChanges('s1', other.dir)).resolves.toBeDefined()
    svc.noteSession('s1', mine.dir)
    await expect(svc.gitChanges('s1', mine.dir.toUpperCase())).resolves.toBeDefined() // same folder, other case
    await expect(svc.gitChanges('s1', other.dir)).rejects.toMatchObject({ code: 'denied' })
    await expect(svc.gitDiff('s1', other.dir, { scope: 'all' })).rejects.toMatchObject({
      code: 'denied'
    })
    await expect(svc.gitPr('s1', other.dir)).rejects.toMatchObject({ code: 'denied' })
    await expect(svc.openCompare('s1', other.dir)).rejects.toMatchObject({ code: 'denied' })
    expect(changesSummary).toHaveBeenCalledTimes(2)
    // The welcome screen asks before any session exists: branches stay open.
    await expect(svc.gitBranches(other.dir)).resolves.toBeDefined()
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

describe('GitService PR binding', () => {
  const URL12 = 'https://github.com/o/r/pull/12'
  const GH_OK = { installed: true, authed: true, github: { owner: 'o', repo: 'r' } }

  function setup(gh: Partial<{ status: unknown; prForBranch: unknown }> = {}): {
    svc: GitService
    file: string
    sent: unknown[]
    r: TempRepo
    prForBranch: ReturnType<typeof vi.fn>
  } {
    const r = repo()
    r.git('checkout', '-q', '-b', 'feat')
    const file = tmpFile()
    const sent: unknown[] = []
    const prForBranch = (gh.prForBranch as ReturnType<typeof vi.fn>) ?? vi.fn(async () => null)
    const { svc } = service(file, {
      broadcast: (e) => sent.push(e),
      gh: {
        status: (gh.status as never) ?? vi.fn(async () => GH_OK),
        prForBranch: prForBranch as never
      }
    })
    svc.noteSession('s1', r.dir)
    return { svc, file, sent, r, prForBranch }
  }
  const saved = (file: string): { sessions: Record<string, { prs: unknown[] }> } =>
    JSON.parse(readFileSync(file, 'utf8'))
  const tool = (cmd: string, output: string, type = 'tool_call_update'): never =>
    ({
      sessionId: 's1',
      type: 'update',
      update: {
        sessionUpdate: type,
        toolCallId: 't1',
        name: 'run_command',
        kind: 'execute',
        rawInput: { CommandLine: cmd },
        rawOutput: {
          output: `Command exited with code 0.\n\nCommand output:\n${output}`,
          exit_code: 0
        }
      }
    }) as never
  const text = (t: string): never =>
    ({
      sessionId: 's1',
      type: 'update',
      update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: t } }
    }) as never

  it('binds a PR from a gh pr create tool call', async () => {
    const { svc, file, sent } = setup()
    svc.onManagerEvent(tool('gh pr create --fill', `Creating pull request\n\n${URL12}\n`))
    await vi.waitFor(() => expect(saved(file).sessions.s1?.prs).toHaveLength(1))
    expect(saved(file).sessions.s1.prs[0]).toMatchObject({ branch: 'feat', url: URL12, number: 12 })
    expect(sent).toContainEqual({
      type: 'pr',
      sessionId: 's1',
      pr: expect.objectContaining({ url: URL12 })
    })
  })

  it('does not bind a URL printed by some other command, nor for unknown sessions', async () => {
    const { svc, file } = setup()
    svc.onManagerEvent(tool('gh pr view 12', `${URL12}\n`))
    svc.onManagerEvent({ ...tool('gh pr create', `${URL12}\n`), sessionId: 'other' } as never)
    await new Promise((r) => setTimeout(r, 150))
    expect(() => readFileSync(file, 'utf8')).toThrow()
  })

  it('binds once per URL', async () => {
    const { svc, file } = setup()
    svc.onManagerEvent(tool('gh pr create', `${URL12}\n`))
    await vi.waitFor(() => expect(saved(file).sessions.s1?.prs).toHaveLength(1))
    svc.onManagerEvent(tool('gh pr create', `${URL12}\n`))
    svc.onManagerEvent(text(`<pr-created>${URL12}</pr-created>`))
    await new Promise((r) => setTimeout(r, 150))
    expect(saved(file).sessions.s1.prs).toHaveLength(1)
  })

  it('binds from a pr-created tag split across chunks', async () => {
    const { svc, file } = setup()
    for (const t of ['<pr-', 'created>https://github.com/o/r/pull/7</pr-', 'created>'])
      svc.onManagerEvent(text(t))
    await vi.waitFor(() => expect(saved(file).sessions.s1?.prs).toHaveLength(1))
    expect(saved(file).sessions.s1.prs[0]).toMatchObject({ number: 7, branch: 'feat' })
  })

  it('does not bind on a detached HEAD', async () => {
    const { svc, file, r } = setup()
    r.git('checkout', '-q', '--detach')
    svc.onManagerEvent(tool('gh pr create', `${URL12}\n`))
    await new Promise((res) => setTimeout(res, 200))
    expect(() => readFileSync(file, 'utf8')).toThrow()
  })

  it('PR follows the branch', async () => {
    const { svc, file, r } = setup()
    svc.onManagerEvent(tool('gh pr create', `${URL12}\n`))
    await vi.waitFor(() => expect(saved(file).sessions.s1?.prs).toHaveLength(1))
    expect((await svc.gitPr('s1', r.dir)).pr).toMatchObject({ url: URL12 })
    r.git('checkout', '-q', 'main')
    const onMain = await svc.gitPr('s1', r.dir)
    expect(onMain.pr).toBeNull()
    expect(onMain.branch).toBe('main')
    r.git('checkout', '-q', 'feat')
    expect((await svc.gitPr('s1', r.dir)).pr).toMatchObject({ url: URL12, branch: 'feat' })
  })

  it('looks up an existing PR on open and stores it', async () => {
    const found = {
      url: 'https://github.com/o/r/pull/3',
      number: 3,
      branch: 'feat',
      state: 'OPEN' as const
    }
    const { svc, file, r, prForBranch } = setup({ prForBranch: vi.fn(async () => found) })
    expect((await svc.gitPr('s1', r.dir)).pr).toEqual(found)
    expect(prForBranch).toHaveBeenCalledWith(r.dir, 'feat')
    expect(saved(file).sessions.s1.prs).toEqual([found])
  })

  it('refreshes the state of a bound PR when gh is usable', async () => {
    const merged = { url: URL12, number: 12, branch: 'feat', state: 'MERGED' as const }
    const { svc, r } = setup({ prForBranch: vi.fn(async () => merged) })
    svc.onManagerEvent(tool('gh pr create', `${URL12}\n`))
    await vi.waitFor(async () => expect((await svc.gitPr('s1', r.dir)).pr?.state).toBe('MERGED'))
  })

  it('does not call gh for lookups when it is not authed', async () => {
    const { svc, r, prForBranch } = setup({
      status: vi.fn(async () => ({ ...GH_OK, authed: false }))
    })
    const res = await svc.gitPr('s1', r.dir)
    expect(res.pr).toBeNull()
    expect(res.gh.authed).toBe(false)
    expect(prForBranch).not.toHaveBeenCalled()
  })

  it('pushed means an upstream with nothing ahead; dirty follows the work tree', async () => {
    const { svc, r } = setup()
    expect(await svc.gitPr('s1', r.dir)).toMatchObject({ pushed: false, dirty: false })
    const bare = mkdtempSync(join(tmpdir(), 'agy-bare-'))
    cleanups.push(() => rmSync(bare, { recursive: true, force: true }))
    r.git('init', '-q', '--bare', bare)
    r.git('remote', 'add', 'origin', bare)
    r.git('push', '-q', '-u', 'origin', 'feat')
    expect((await svc.gitPr('s1', r.dir)).pushed).toBe(true)
    r.write('b.txt', 'x\n')
    r.git('add', '-A')
    r.git('commit', '-q', '-m', 'ahead')
    expect((await svc.gitPr('s1', r.dir)).pushed).toBe(false)
    r.write('c.txt', 'y\n')
    expect((await svc.gitPr('s1', r.dir)).dirty).toBe(true)
  })

  it('ignores events while a load is in flight, binds the same event after', async () => {
    const { svc, file } = setup()
    svc.beginLoad('s1')
    svc.onManagerEvent(tool('gh pr create', `${URL12}\n`))
    svc.onManagerEvent(text(`<pr-created>${URL12}</pr-created>`))
    await new Promise((r) => setTimeout(r, 200))
    expect(() => readFileSync(file, 'utf8')).toThrow()
    svc.endLoad('s1')
    svc.onManagerEvent(tool('gh pr create', `${URL12}\n`))
    await vi.waitFor(() => expect(saved(file).sessions.s1?.prs).toHaveLength(1))
  })

  it('binds a tag at the start of a chunk longer than the tail, and never re-detects it', async () => {
    const { svc, file, r } = setup()
    r.git('checkout', '-q', '--detach') // the first bind attempt fails
    svc.onManagerEvent(text(`<pr-created>${URL12}</pr-created>${'x'.repeat(2000)}`))
    await new Promise((res) => setTimeout(res, 200))
    r.git('checkout', '-q', 'feat')
    svc.onManagerEvent(text('unrelated'))
    await new Promise((res) => setTimeout(res, 200))
    expect(() => readFileSync(file, 'utf8')).toThrow() // old tag was consumed, not retried
    svc.onManagerEvent(text(`<pr-created>${URL12}</pr-created>${'y'.repeat(2000)}`))
    await vi.waitFor(() => expect(saved(file).sessions.s1?.prs).toHaveLength(1))
  })

  it('binds only the last PR URL of a gh pr create output', async () => {
    const { svc, file } = setup()
    svc.onManagerEvent(
      tool('gh pr create && gh pr list', `https://github.com/o/r/pull/2\n${URL12}\n`)
    )
    await vi.waitFor(() => expect(saved(file).sessions.s1?.prs).toHaveLength(1))
    expect(saved(file).sessions.s1.prs[0]).toMatchObject({ number: 12 })
  })

  it('onManagerEvent never throws on odd events', () => {
    const { svc } = setup()
    for (const e of [
      null,
      {},
      { sessionId: 's1', type: 'update' },
      {
        sessionId: 's1',
        type: 'update',
        update: { sessionUpdate: 'tool_call', rawOutput: { output: 5 } }
      }
    ])
      expect(() => svc.onManagerEvent(e as never)).not.toThrow()
  })

  describe('openCompare', () => {
    const pushed = (r: TempRepo, branch: string): void => {
      if (!r.git('remote').includes('origin'))
        r.git('remote', 'add', 'origin', 'https://github.com/o/r.git')
      r.git('update-ref', `refs/remotes/origin/${branch}`, 'HEAD')
      r.git('config', `branch.${branch}.remote`, 'origin')
      r.git('config', `branch.${branch}.merge`, `refs/heads/${branch}`)
    }

    it('opens the compare page of a pushed branch (names URL-encoded)', async () => {
      const r = repo()
      r.git('checkout', '-q', '-b', 'feat/x#1')
      pushed(r, 'feat/x#1')
      const openExternal = vi.fn(async () => {})
      const { svc } = service(tmpFile(), { openExternal })
      expect(await svc.openCompare('s1', r.dir)).toBe('opened')
      expect(openExternal).toHaveBeenCalledWith(
        'https://github.com/o/r/compare/main...feat%2Fx%231?expand=1'
      )
    })

    it('uses the session compare branch as base', async () => {
      const r = repo()
      r.git('branch', 'dev')
      r.git('checkout', '-q', '-b', 'feat')
      pushed(r, 'feat')
      const openExternal = vi.fn(async () => {})
      const { svc } = service(tmpFile(), { openExternal })
      await svc.gitSetCompare('s1', 'dev')
      await svc.openCompare('s1', r.dir)
      expect(openExternal).toHaveBeenCalledWith(
        'https://github.com/o/r/compare/dev...feat?expand=1'
      )
    })

    it('says not_pushed without an upstream or with unpushed commits, and opens nothing', async () => {
      const r = repo()
      r.git('checkout', '-q', '-b', 'feat')
      r.git('remote', 'add', 'origin', 'https://github.com/o/r.git')
      const openExternal = vi.fn(async () => {})
      const { svc } = service(tmpFile(), { openExternal })
      expect(await svc.openCompare('s1', r.dir)).toBe('not_pushed')
      pushed(r, 'feat')
      r.write('b.txt', 'x\n')
      r.git('add', '-A')
      r.git('commit', '-q', '-m', 'more')
      expect(await svc.openCompare('s1', r.dir)).toBe('not_pushed')
      expect(openExternal).not.toHaveBeenCalled()
    })

    it('fails instead of claiming success when it cannot open the browser', async () => {
      const r = repo()
      r.git('checkout', '-q', '-b', 'feat')
      pushed(r, 'feat')
      const { svc } = service(tmpFile())
      await expect(svc.openCompare('s1', r.dir)).rejects.toThrow()
    })

    it('says no_remote without a GitHub remote', async () => {
      const r = repo()
      const openExternal = vi.fn(async () => {})
      const { svc } = service(tmpFile(), { openExternal })
      expect(await svc.openCompare('s1', r.dir)).toBe('no_remote')
      expect(openExternal).not.toHaveBeenCalled()
    })
  })
})
