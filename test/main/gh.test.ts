import { tmpdir } from 'node:os'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { __setGhExec, ghStatus, parseGithubRemote, prForBranch } from '../../src/main/git/gh'
import { makeRepo, type TempRepo } from './git-helpers'

type Cb = (
  err: (Error & { code?: string | number; killed?: boolean }) | null,
  o: string,
  e: string
) => void
type Call = { cmd: string; args: string[]; opts: Record<string, unknown> }

const cleanups: Array<() => void> = []
afterEach(() => {
  vi.useRealTimers()
  __setGhExec(null)
  for (const c of cleanups.splice(0)) c()
})

function ghRepo(url = 'https://github.com/o/r.git'): TempRepo {
  const r = makeRepo()
  cleanups.push(r.cleanup)
  r.git('remote', 'add', 'origin', url)
  return r
}

function fake(
  handler: (args: string[]) => {
    err?: Partial<Error> & { code?: string; killed?: boolean }
    out?: string
  }
): Call[] {
  const calls: Call[] = []
  __setGhExec((cmd, args, opts, cb) => {
    calls.push({ cmd, args, opts: opts as unknown as Record<string, unknown> })
    const r = handler(args)
    ;(cb as Cb)((r.err as never) ?? null, r.out ?? '', '')
  })
  return calls
}

describe('parseGithubRemote', () => {
  it('reads https, scp-style and ssh remotes', () => {
    for (const v of [
      'origin\thttps://github.com/o/r.git (push)',
      'origin\tgit@github.com:o/r.git (fetch)',
      'origin\tssh://git@github.com/o/r (fetch)',
      'origin\thttps://github.com/o/r (fetch)'
    ])
      expect(parseGithubRemote(v)).toEqual({ owner: 'o', repo: 'r' })
  })
  it('is null for other hosts and empty output', () => {
    expect(parseGithubRemote('origin\thttps://gitlab.com/o/r.git (push)')).toBeNull()
    expect(parseGithubRemote('origin\thttps://github.com.evil.io/o/r.git (push)')).toBeNull()
    expect(parseGithubRemote('')).toBeNull()
  })
})

describe('ghStatus', () => {
  it('reports gh as not installed on ENOENT', async () => {
    fake(() => ({ err: { code: 'ENOENT' } }))
    expect(await ghStatus(ghRepo().dir)).toEqual({
      installed: false,
      authed: false,
      github: { owner: 'o', repo: 'r' }
    })
  })
  it('reports not authed when auth status exits 1', async () => {
    fake(() => ({ err: { code: '1' } }))
    expect(await ghStatus(ghRepo().dir)).toMatchObject({ installed: true, authed: false })
  })
  it('is authed on success, github null without a GitHub remote', async () => {
    fake(() => ({ out: 'Logged in' }))
    expect(await ghStatus(ghRepo('https://gitlab.com/o/r.git').dir)).toEqual({
      installed: true,
      authed: true,
      github: null
    })
  })
  it('caches for 60 seconds per repo, then asks again', async () => {
    vi.useFakeTimers()
    const calls = fake(() => ({ out: '' }))
    const r = ghRepo()
    await ghStatus(r.dir)
    await ghStatus(r.dir)
    expect(calls).toHaveLength(1)
    vi.setSystemTime(Date.now() + 61_000)
    await ghStatus(r.dir)
    expect(calls).toHaveLength(2)
  })
  it('launches gh from the temp dir without prompts, hidden, with a 15 s timeout', async () => {
    const calls = fake(() => ({ out: '' }))
    await ghStatus(ghRepo().dir)
    const c = calls[0]
    expect(c.cmd).toBe('gh')
    expect(c.args).toEqual(['auth', 'status'])
    expect(c.opts.cwd).toBe(tmpdir())
    expect(c.opts.timeout).toBe(15_000)
    expect(c.opts.windowsHide).toBe(true)
    expect((c.opts.env as Record<string, string>).GH_PROMPT_DISABLED).toBe('1')
  })
})

describe('prForBranch', () => {
  it('maps an open draft to DRAFT and scopes the call with -R', async () => {
    const calls = fake(() => ({
      out: JSON.stringify([
        {
          url: 'https://github.com/o/r/pull/3',
          number: 3,
          state: 'OPEN',
          isDraft: true
        }
      ])
    }))
    const pr = await prForBranch(ghRepo().dir, 'feat')
    expect(pr).toEqual({
      url: 'https://github.com/o/r/pull/3',
      number: 3,
      branch: 'feat',
      state: 'DRAFT'
    })
    expect(calls[0].args).toEqual([
      'pr',
      'list',
      '--head',
      'feat',
      '-R',
      'o/r',
      '--state',
      'all',
      '--limit',
      '1',
      '--json',
      'url,number,state,isDraft'
    ])
  })
  it('keeps MERGED and plain OPEN', async () => {
    fake(() => ({
      out: JSON.stringify([
        {
          url: 'https://github.com/o/r/pull/4',
          number: 4,
          state: 'MERGED',
          isDraft: false
        }
      ])
    }))
    expect((await prForBranch(ghRepo().dir, 'm'))?.state).toBe('MERGED')
  })
  it('an all-digit branch name is a --head filter, never a PR number', async () => {
    const calls = fake(() => ({ out: '[]' }))
    expect(await prForBranch(ghRepo().dir, '123')).toBeNull()
    expect(calls[0].args.slice(0, 4)).toEqual(['pr', 'list', '--head', '123'])
    expect(calls[0].args).not.toContain('view')
  })
  it('does not pass an inherited GIT_DIR to gh', async () => {
    const calls = fake(() => ({ out: '' }))
    const dir = ghRepo().dir
    const old = process.env.GIT_DIR
    process.env.GIT_DIR = 'C:/elsewhere/.git'
    try {
      await ghStatus(dir)
    } finally {
      if (old === undefined) delete process.env.GIT_DIR
      else process.env.GIT_DIR = old
    }
    expect((calls[0].opts.env as Record<string, string>).GIT_DIR).toBeUndefined()
  })
  it('is null (not an error) when no PR exists', async () => {
    fake(() => ({ err: { code: '1' } }))
    expect(await prForBranch(ghRepo().dir, 'none')).toBeNull()
  })
  it('is null on timeout and for a non-GitHub remote (no gh call)', async () => {
    fake(() => ({ err: { killed: true } }))
    expect(await prForBranch(ghRepo().dir, 'slow')).toBeNull()
    const calls = fake(() => ({ out: '{}' }))
    expect(await prForBranch(ghRepo('https://gitlab.com/o/r').dir, 'x')).toBeNull()
    expect(calls).toHaveLength(0)
  })
  it('rejects flag-like branch names', async () => {
    fake(() => ({ out: '{}' }))
    await expect(prForBranch(ghRepo().dir, '--web')).rejects.toMatchObject({ code: 'denied' })
  })
})
