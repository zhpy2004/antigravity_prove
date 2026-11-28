import { execFile, execFileSync } from 'node:child_process'
import { mkdirSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { __setExec } from '../../src/main/git/run-git'
import { changesSummary, computeDiff, synthUntrackedPatch } from '../../src/main/git/changes'
import { parseUnifiedDiff } from '../../src/shared/diff-parse'
import { makeRepo, type TempRepo } from './git-helpers'
vi.setConfig({ testTimeout: 60_000 })

const repos: TempRepo[] = []
function repo(o?: { commits?: number }): TempRepo {
  const r = makeRepo(o)
  repos.push(r)
  return r
}
afterEach(() => {
  for (const r of repos.splice(0)) r.cleanup()
})

/** main with 1 commit; branch feat with one commit (b.txt), one staged (c.txt), one unstaged (a.txt), one untracked (u.txt). */
function featRepo(): TempRepo {
  const r = repo()
  r.write('c.txt', 'c1\n')
  r.git('add', '-A')
  r.git('commit', '-q', '-m', 'add c')
  r.git('checkout', '-q', '-b', 'feat')
  r.write('b.txt', 'b1\nb2\n')
  r.git('add', '-A')
  r.git('commit', '-q', '-m', 'feat commit')
  r.write('c.txt', 'c1\nc2\n')
  r.git('add', 'c.txt')
  r.write('a.txt', 'line 1\nextra\n')
  r.write('u.txt', 'u1\nu2\nu3\n')
  return r
}

describe('changesSummary / computeDiff', () => {
  // Read-only cases share one fixture; tests that change the repo build their own.
  let shared: TempRepo
  beforeAll(() => {
    shared = featRepo()
    repos.splice(repos.indexOf(shared), 1) // the per-test cleanup must not remove it
  })
  afterAll(() => shared.cleanup())

  it('all changes include committed, staged, unstaged and untracked', async () => {
    const r = shared
    const s = await changesSummary(r.dir, null)
    expect(s.files.map((f) => f.path).sort()).toEqual(['a.txt', 'b.txt', 'c.txt', 'u.txt'])
    expect(s.files.filter((f) => f.untracked).map((f) => f.path)).toEqual(['u.txt'])
    const mb = r.git('merge-base', 'main', 'HEAD').trim()
    const num = r
      .git('diff', '--numstat', mb)
      .trim()
      .split('\n')
      .map((l) => l.split('\t').map(Number))
    const addTracked = num.reduce((n, l) => n + l[0], 0)
    const delTracked = num.reduce((n, l) => n + l[1], 0)
    expect(s.additions).toBe(addTracked + 3)
    expect(s.deletions).toBe(delTracked)
    expect(s.dirty).toBe(true)
    expect(s.base?.unknown).toBe(false)
    const d = await computeDiff(r.dir, null, { scope: 'all' })
    expect(
      parseUnifiedDiff(d.patch)
        .map((f) => f.path)
        .sort()
    ).toEqual(['a.txt', 'b.txt', 'c.txt', 'u.txt'])
  })

  it('uncommitted excludes branch commits', async () => {
    const r = shared
    const d = await computeDiff(r.dir, null, { scope: 'uncommitted' })
    expect(d.files.map((f) => f.path).sort()).toEqual(['a.txt', 'c.txt', 'u.txt'])
  })

  it('works from a subfolder with root-relative paths', async () => {
    const r = shared
    mkdirSync(join(r.dir, 'sub'))
    const s = await changesSummary(join(r.dir, 'sub'), null)
    expect(s.files.map((f) => f.path).sort()).toEqual(['a.txt', 'b.txt', 'c.txt', 'u.txt'])
  })

  it('commit scope shows one commit', async () => {
    const r = shared
    const sha = r.git('rev-parse', 'HEAD').trim()
    const d = await computeDiff(r.dir, null, { scope: 'commit', commit: sha })
    expect(d.commits?.map((c) => c.sha)).toEqual([sha])
    expect(d.commits?.[0]).toMatchObject({ subject: 'feat commit', author: 'Test' })
    expect(d.files.map((f) => f.path)).toEqual(['b.txt'])
    expect(parseUnifiedDiff(d.patch).map((f) => f.path)).toEqual(['b.txt'])
    expect(d.olderCommits).toBe(0)
    await expect(
      computeDiff(r.dir, null, { scope: 'commit', commit: 'HEAD' })
    ).rejects.toMatchObject({ code: 'denied' })
    await expect(computeDiff(r.dir, null, { scope: 'commit' })).rejects.toMatchObject({
      code: 'denied'
    })
  })

  it('commit scope handles a root commit', async () => {
    const r = repo()
    const sha = r.git('rev-parse', 'HEAD').trim()
    const d = await computeDiff(r.dir, null, { scope: 'commit', commit: sha })
    expect(d.files.map((f) => f.path)).toEqual(['a.txt'])
    expect(d.files[0].status).toBe('A')
  })

  it('lists at most 50 commits', async () => {
    const r = repo()
    r.git('checkout', '-q', '-b', 'feat')
    // One fast-import stream instead of 53 `git commit` processes.
    const lines: string[] = []
    for (let i = 0; i < 53; i++) {
      lines.push('commit refs/heads/feat', `committer T <t@example.com> ${1700000000 + i} +0000`)
      lines.push(`data ${`e${i}`.length}`, `e${i}`)
      if (i === 0) lines.push('from refs/heads/main')
      lines.push('')
    }
    const stream = lines.join('\n') + '\n'
    execFileSync('git', ['fast-import', '--quiet'], {
      cwd: r.dir,
      input: stream,
      windowsHide: true
    })
    r.git('reset', '-q', '--hard', 'feat')
    const d = await computeDiff(r.dir, null, { scope: 'all' })
    expect(d.commits).toHaveLength(50)
    expect(d.olderCommits).toBe(3)
    expect(d.commits?.[0].subject).toBe('e52')
  })

  it('untracked limits', async () => {
    const r = repo()
    for (let i = 0; i < 201; i++) r.write(`many/f${String(i).padStart(3, '0')}.txt`, `x${i}\n`)
    const d = await computeDiff(r.dir, null, { scope: 'uncommitted' })
    const skipped = d.files.filter((f) => f.skipped)
    expect(skipped).toHaveLength(1)
    expect(skipped[0].path).toBe('many/f200.txt')
    expect(d.patch).not.toContain('many/f200.txt')
    expect(d.patch).toContain('many/f199.txt')
  })

  it('big and binary untracked files', async () => {
    const r = repo()
    r.write('big.txt', 'x'.repeat(1_500_000))
    writeFileSync(join(r.dir, 'bin.dat'), Buffer.from([1, 2, 0, 3, 4]))
    const d = await computeDiff(r.dir, null, { scope: 'uncommitted' })
    const big = d.files.find((f) => f.path === 'big.txt')
    const bin = d.files.find((f) => f.path === 'bin.dat')
    expect(big).toMatchObject({ skipped: true, untracked: true })
    expect(d.patch).not.toContain('big.txt')
    expect(bin).toMatchObject({ binary: true, untracked: true, additions: 0 })
    const parsed = parseUnifiedDiff(d.patch)
    expect(parsed.map((f) => f.path)).toEqual(['bin.dat'])
    expect(parsed[0].binary).toBe(true)
  })

  it('ignoreWhitespace hides indentation-only changes', async () => {
    const r = repo()
    r.write('i.txt', 'a\nb\n')
    r.git('add', '-A')
    r.git('commit', '-q', '-m', 'i')
    r.write('i.txt', '  a\n  b\n')
    expect(
      (await computeDiff(r.dir, null, { scope: 'uncommitted' })).files.map((f) => f.path)
    ).toEqual(['i.txt'])
    const d = await computeDiff(r.dir, null, { scope: 'uncommitted', ignoreWhitespace: true })
    expect(d.files).toEqual([])
    expect(d.patch).toBe('')
  })

  it('non-ASCII paths come back unescaped', async () => {
    const r = repo()
    r.write('docs/设计 稿.md', 'old\n')
    r.git('add', '-A')
    r.git('commit', '-q', '-m', 'doc')
    r.write('docs/设计 稿.md', 'new\n')
    r.write('docs/新 文件.md', 'n\n')
    const d = await computeDiff(r.dir, null, { scope: 'uncommitted' })
    expect(d.files.map((f) => f.path).sort()).toEqual(['docs/新 文件.md', 'docs/设计 稿.md'].sort())
    expect(
      parseUnifiedDiff(d.patch)
        .map((f) => f.path)
        .sort()
    ).toEqual(['docs/新 文件.md', 'docs/设计 稿.md'].sort())
  })

  it('reports renames', async () => {
    const r = repo()
    r.write('old.txt', 'one\ntwo\nthree\nfour\n')
    r.git('add', '-A')
    r.git('commit', '-q', '-m', 'old')
    r.git('mv', 'old.txt', 'new.txt')
    const s = await changesSummary(r.dir, null)
    expect(s.files).toEqual([
      expect.objectContaining({ path: 'new.txt', oldPath: 'old.txt', status: 'R' })
    ])
  })

  it('reports a rename that also edits the file', async () => {
    const r = repo()
    r.write('old.txt', 'one\ntwo\nthree\nfour\nfive\nsix\n')
    r.git('add', '-A')
    r.git('commit', '-q', '-m', 'old')
    r.git('mv', 'old.txt', 'new.txt')
    r.write('new.txt', 'one\ntwo\nthree\nfour\nfive\nSIX\nseven\n')
    const s = await changesSummary(r.dir, null)
    expect(s.files).toEqual([
      expect.objectContaining({
        path: 'new.txt',
        oldPath: 'old.txt',
        status: 'R',
        additions: 2,
        deletions: 1
      })
    ])
    const d = await computeDiff(r.dir, null, { scope: 'uncommitted' })
    expect(parseUnifiedDiff(d.patch)).toMatchObject([
      { path: 'new.txt', oldPath: 'old.txt', status: 'R' }
    ])
  })

  it('tracked binary files report binary with zero counts', async () => {
    const r = repo()
    writeFileSync(join(r.dir, 'img.bin'), Buffer.from([0, 1, 2, 3]))
    r.git('add', '-A')
    r.git('commit', '-q', '-m', 'bin')
    writeFileSync(join(r.dir, 'img.bin'), Buffer.from([0, 9, 8, 7, 6]))
    const s = await changesSummary(r.dir, null)
    expect(s.files).toEqual([
      expect.objectContaining({
        path: 'img.bin',
        status: 'M',
        binary: true,
        additions: 0,
        deletions: 0,
        untracked: false
      })
    ])
    expect(s.additions).toBe(0)
  })

  it('a locked index does not block reads', async () => {
    const r = featRepo()
    writeFileSync(join(r.dir, '.git', 'index.lock'), '')
    const s = await changesSummary(r.dir, null)
    expect(s.files).toHaveLength(4)
    expect(s.dirty).toBe(true)
  })

  it('compare override', async () => {
    const r = featRepo()
    // feat2 sits at feat's tip, so the fork point moves there and b.txt (a branch commit) drops out.
    r.git('branch', 'feat2', 'feat')
    const s = await changesSummary(r.dir, 'feat2')
    expect(s.base?.branch).toBe('feat2')
    expect(s.base?.mergeBase).toBe(r.git('rev-parse', 'feat').trim())
    expect(s.files.map((f) => f.path).sort()).toEqual(['a.txt', 'c.txt', 'u.txt'])
    const def = await changesSummary(r.dir, null)
    expect(def.files.map((f) => f.path)).toContain('b.txt')
    await expect(changesSummary(r.dir, '-x')).rejects.toMatchObject({ code: 'denied' })
  })

  it('dirty follows git status', async () => {
    const r = repo()
    expect((await changesSummary(r.dir, null)).dirty).toBe(false)
    r.write('n.txt', 'n\n')
    expect((await changesSummary(r.dir, null)).dirty).toBe(true)
    r.git('add', '-A')
    expect((await changesSummary(r.dir, null)).dirty).toBe(true)
    r.git('commit', '-q', '-m', 'n')
    expect((await changesSummary(r.dir, null)).dirty).toBe(false)
  })

  it('empty repo and non-repo', async () => {
    const r = repo({ commits: 0 })
    r.write('x.txt', 'x\n')
    const s = await changesSummary(r.dir, null)
    expect(s.files.map((f) => f.path)).toEqual(['x.txt'])
    r.git('add', '-A')
    expect((await changesSummary(r.dir, null)).files.map((f) => f.path)).toEqual(['x.txt'])
    const d = await computeDiff(r.dir, null, { scope: 'all' })
    expect(d.commits).toEqual([])
    const none = await changesSummary(join(r.dir, 'nope'), null)
    expect(none).toEqual({
      repo: { kind: 'not_repo' },
      files: [],
      additions: 0,
      deletions: 0,
      dirty: false
    })
  })

  it('does not touch the index', async () => {
    const r = shared
    const before = r.git('status', '--porcelain=v2')
    await computeDiff(r.dir, null, { scope: 'all' })
    expect(r.git('status', '--porcelain=v2')).toBe(before)
  })
})

describe('synthUntrackedPatch', () => {
  it('builds a parseable new-file patch', () => {
    const r = repo()
    r.write('t.txt', 'a\nb')
    const p = synthUntrackedPatch(r.dir, 't.txt')
    expect(p).toMatchObject({ additions: 2, binary: false, skipped: false })
    const [f] = parseUnifiedDiff(p.patch)
    expect(f).toMatchObject({ path: 't.txt', status: 'A', additions: 2 })
    expect(f.hunks[0].lines[1].noNewline).toBe(true)
  })

  it('handles empty files and non-regular entries', () => {
    const r = repo()
    r.write('e.txt', '')
    const e = synthUntrackedPatch(r.dir, 'e.txt')
    expect(e).toMatchObject({ additions: 0, binary: false, skipped: false })
    expect(parseUnifiedDiff(e.patch)).toMatchObject([{ path: 'e.txt', status: 'A' }])
    mkdirSync(join(r.dir, 'dir'))
    expect(synthUntrackedPatch(r.dir, 'dir').skipped).toBe(true)
    expect(synthUntrackedPatch(r.dir, 'missing.txt').skipped).toBe(true)
    try {
      symlinkSync(join(r.dir, 'e.txt'), join(r.dir, 'ln'))
      expect(synthUntrackedPatch(r.dir, 'ln').skipped).toBe(true)
    } catch {
      /* symlinks need privileges on Windows */
    }
  })
})

describe('unknown base', () => {
  it('compares against HEAD (not the empty tree) when no default branch is found', async () => {
    const r = repo()
    r.git('branch', '-m', 'main', 'trunk')
    r.write('b.txt', 'b\n')
    r.write('c.txt', 'c\n')
    r.git('add', '-A')
    r.git('commit', '-q', '-m', 'more')
    r.write('a.txt', 'line 1\nchanged\n')
    const s = await changesSummary(r.dir, null)
    expect(s.base?.unknown).toBe(true)
    expect(s.files.map((f) => f.path)).toEqual(['a.txt'])
    expect(s.additions).toBe(1)
  })
})

describe('summary stamp', () => {
  it('changes when a file is edited without changing the line counts', async () => {
    const r = repo()
    r.write('a.txt', 'line 2\n')
    const before = await changesSummary(r.dir, null)
    expect(await changesSummary(r.dir, null)).toEqual(before)
    r.write('a.txt', 'line X\n')
    utimesSync(join(r.dir, 'a.txt'), new Date(2020, 1, 1), new Date(2020, 1, 1))
    const after = await changesSummary(r.dir, null)
    expect([after.additions, after.deletions]).toEqual([before.additions, before.deletions])
    expect(after.stamp).not.toBe(before.stamp)
  })
})

describe('git process cost', () => {
  it('a summary reads the diff once and status once (raw + numstat merged)', async () => {
    const r = repo()
    r.write('a.txt', 'line 1\nx\n')
    r.write('u.txt', 'u\n')
    const seen: string[][] = []
    __setExec(((cmd: string, args: string[], opts: unknown, cb: unknown) => {
      seen.push(args)
      return (execFile as unknown as (...a: unknown[]) => unknown)(cmd, args, opts, cb)
    }) as never)
    try {
      await changesSummary(r.dir, null)
    } finally {
      __setExec(null)
    }
    const sub = (a: string[]): string => a[a.indexOf('core.fsmonitor=false') + 1]
    const diffs = seen.filter((a) => sub(a) === 'diff')
    expect(diffs).toHaveLength(1)
    expect(diffs[0]).toContain('--raw')
    expect(diffs[0]).toContain('--numstat')
    expect(seen.filter((a) => sub(a) === 'status')).toHaveLength(1)
    expect(seen.filter((a) => sub(a) === 'ls-files')).toHaveLength(0)
  })
})
