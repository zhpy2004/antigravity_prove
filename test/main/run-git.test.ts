import { tmpdir } from 'node:os'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  __setExec,
  GitError,
  gitVersionOk,
  runGit,
  runGitWrite,
  validateBranch
} from '../../src/main/git/run-git'
import { repoState } from '../../src/main/git/repo-info'

type Call = { cmd: string; args: string[]; opts: Record<string, unknown> }

function okExec(stdout = ''): { calls: Call[]; fn: Parameters<typeof __setExec>[0] } {
  const calls: Call[] = []
  return {
    calls,
    fn: (cmd, args, opts, cb) => {
      calls.push({ cmd, args, opts: opts as unknown as Record<string, unknown> })
      cb(null, stdout, '')
      return undefined
    }
  }
}

afterEach(() => {
  vi.useRealTimers()
  __setExec(null)
})

describe('runGit', () => {
  it('drops variables that would redirect git to another repository', async () => {
    const keys = [
      'GIT_DIR',
      'GIT_WORK_TREE',
      'GIT_INDEX_FILE',
      'GIT_COMMON_DIR',
      'GIT_OBJECT_DIRECTORY'
    ]
    for (const k of keys) process.env[k] = '/elsewhere'
    try {
      const { calls, fn } = okExec('')
      __setExec(fn)
      await runGit('/repo', ['status'])
      await runGitWrite('/repo', 'worktree-prune', [])
      expect(calls).toHaveLength(2)
      for (const c of calls) for (const k of keys) expect(c.opts.env).not.toHaveProperty(k)
      expect(calls[0].opts.env.GIT_TERMINAL_PROMPT).toBe('0')
    } finally {
      for (const k of keys) delete process.env[k]
    }
  })

  it('allows status with --untracked-files=all', async () => {
    const { calls, fn } = okExec('')
    __setExec(fn)
    await runGit('/repo', ['status', '--porcelain', '-z', '--untracked-files=all'])
    expect(calls[0].args.slice(-4)).toEqual([
      'status',
      '--porcelain',
      '-z',
      '--untracked-files=all'
    ])
  })

  it('passes args as an array with hardened env', async () => {
    const { calls, fn } = okExec('ok')
    __setExec(fn)
    expect(await runGit('/repo', ['status', '--porcelain'])).toBe('ok')
    expect(calls).toHaveLength(1)
    expect(calls[0].cmd).toBe('git')
    expect(calls[0].args).toEqual([
      '-C',
      '/repo',
      '-c',
      'core.quotepath=false',
      '-c',
      'core.fsmonitor=false',
      'status',
      '--porcelain'
    ])
    expect(calls[0].opts.cwd).toBe(tmpdir())
    expect(calls[0].opts.windowsHide).toBe(true)
    expect(calls[0].opts.maxBuffer).toBe(32 * 1024 * 1024)
    expect(calls[0].opts).not.toHaveProperty('shell')
    expect(calls[0].opts.env).toMatchObject({
      GIT_TERMINAL_PROMPT: '0',
      LC_ALL: 'C',
      GIT_NO_LAZY_FETCH: '1',
      GIT_OPTIONAL_LOCKS: '0'
    })
  })

  it('rejects commands outside the allowlist', async () => {
    const { calls, fn } = okExec()
    __setExec(fn)
    for (const args of [
      ['commit', '-m', 'x'],
      ['push'],
      ['checkout', 'main'],
      ['-c', 'core.pager=x', 'status'],
      ['worktree', 'add', 'x'],
      ['config', 'user.name', 'x'],
      ['remote', 'add', 'o', 'u'],
      ['diff', '--output=/tmp/x'],
      ['symbolic-ref', 'HEAD', 'refs/heads/x'],
      ['symbolic-ref', '-d', 'refs/remotes/origin/HEAD'],
      ['log', '--output=x'],
      ['log', '--outp=x'],
      ['diff', '--o'],
      ['remote', '-v', 'add', 'o', 'u'],
      ['remote', '-v', 'remove', 'o'],
      ['symbolic-ref', '-qd', 'HEAD'],
      ['symbolic-ref', '--del', 'HEAD'],
      ['symbolic-ref', '--short'],
      ['config', '--get', 'a', 'b'],
      ['show', '--output', 'x'],
      ['remote', 'remove', 'o'],
      ['config', '--get-all', 'x'],
      []
    ]) {
      await expect(runGit('/repo', args)).rejects.toMatchObject({
        name: 'GitError',
        code: 'denied'
      })
    }
    expect(calls).toHaveLength(0)
  })

  it('allows the read forms of worktree, remote and config', async () => {
    const { calls, fn } = okExec()
    __setExec(fn)
    await runGit('/r', ['worktree', 'list', '--porcelain'])
    await runGit('/r', ['remote'])
    await runGit('/r', ['config', '--get', 'user.name'])
    expect(calls).toHaveLength(3)
  })

  it('times out', async () => {
    vi.useFakeTimers()
    __setExec(() => undefined) // never calls back
    const p = runGit('/repo', ['status'])
    const assertion = expect(p).rejects.toMatchObject({ code: 'timeout' })
    await vi.advanceTimersByTimeAsync(14_999)
    await vi.advanceTimersByTimeAsync(2)
    await assertion
  })

  it('maps ENOENT to no_git and "not a git repository" to not_repo', async () => {
    __setExec((_c, _a, _o, cb) => {
      cb(Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT' }), '', '')
      return undefined
    })
    await expect(runGit('/r', ['status'])).rejects.toMatchObject({ code: 'no_git' })
    __setExec((_c, _a, _o, cb) => {
      cb(
        Object.assign(new Error('x'), { code: 128 }),
        '',
        'fatal: not a git repository (or any parent)'
      )
      return undefined
    })
    await expect(runGit('/r', ['status'])).rejects.toMatchObject({ code: 'not_repo' })
  })
})

describe('runGit hardening', () => {
  it('forces --no-ext-diff and --no-textconv on diff/show/log', async () => {
    const { calls, fn } = okExec()
    __setExec(fn)
    await runGit('/r', ['diff', '--stat'])
    await runGit('/r', ['log', '--no-textconv', '-1'])
    await runGit('/r', ['show', 'HEAD'])
    expect(calls[0].args.slice(6)).toEqual(['diff', '--no-ext-diff', '--no-textconv', '--stat'])
    expect(calls[1].args.slice(6)).toEqual(['log', '--no-ext-diff', '--no-textconv', '-1'])
    expect(calls[2].args.slice(6)).toEqual(['show', '--no-ext-diff', '--no-textconv', 'HEAD'])
  })

  it('does not add them to other commands', async () => {
    const { calls, fn } = okExec()
    __setExec(fn)
    await runGit('/r', ['status'])
    expect(calls[0].args.slice(6)).toEqual(['status'])
  })

  it('allows the exact read forms', async () => {
    const { calls, fn } = okExec()
    __setExec(fn)
    await runGit('/r', ['remote', '-v'])
    await runGit('/r', ['remote', 'get-url', 'origin'])
    await runGit('/r', ['symbolic-ref', '-q', '--short', 'HEAD'])
    expect(calls).toHaveLength(3)
  })

  it('tells maxBuffer and abort apart from timeout', async () => {
    __setExec((_c, _a, _o, cb) => {
      cb(
        Object.assign(new RangeError('too big'), {
          code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER',
          killed: true
        }),
        '',
        ''
      )
      return undefined
    })
    await expect(runGit('/r', ['status'])).rejects.toMatchObject({ code: 'failed' })
    __setExec((_c, _a, _o, cb) => {
      cb(
        Object.assign(new Error('aborted'), {
          name: 'AbortError',
          code: 'ABORT_ERR',
          killed: true
        }),
        '',
        ''
      )
      return undefined
    })
    await expect(runGitWrite('/r', 'checkout', ['x'])).rejects.toMatchObject({ code: 'cancelled' })
    __setExec((_c, _a, _o, cb) => {
      cb(Object.assign(new Error('t'), { killed: true }), '', '')
      return undefined
    })
    await expect(runGit('/r', ['status'])).rejects.toMatchObject({ code: 'timeout' })
  })
})

describe('runGitWrite', () => {
  it('emits extra -c pairs before the subcommand', async () => {
    const { calls, fn } = okExec()
    __setExec(fn)
    await runGitWrite('/wt', 'checkout', ['main'], { config: { 'core.hooksPath': '/empty' } })
    expect(calls[0].args).toEqual([
      '-C',
      '/wt',
      '-c',
      'core.quotepath=false',
      '-c',
      'core.fsmonitor=false',
      '-c',
      'core.hooksPath=/empty',
      'checkout',
      'main'
    ])
  })

  it('maps ops to subcommands', async () => {
    const { calls, fn } = okExec()
    __setExec(fn)
    await runGitWrite('/r', 'worktree-add', ['-b', 'x', '/p'])
    await runGitWrite('/r', 'branch-delete', ['x'])
    expect(calls[0].args.slice(6)).toEqual(['worktree', 'add', '-b', 'x', '/p'])
    expect(calls[1].args.slice(6)).toEqual(['branch', '-d', 'x'])
  })

  it('ref-delete is a compare-and-delete: update-ref -d <ref> <sha>', async () => {
    const { calls, fn } = okExec()
    __setExec(fn)
    const sha = 'a'.repeat(40)
    await runGitWrite('/r', 'ref-delete', ['refs/heads/agy/x', sha])
    expect(calls[0].args.slice(6)).toEqual(['update-ref', '-d', 'refs/heads/agy/x', sha])
    for (const bad of [
      ['refs/heads/agy/x'],
      ['refs/heads/agy/x', 'HEAD'],
      ['refs/heads/agy/x', sha.slice(1)],
      ['refs/tags/x', sha],
      ['x', sha],
      ['refs/heads/-x', sha],
      ['refs/heads/a..b', sha],
      ['refs/heads/x', sha, '--no-deref']
    ])
      await expect(runGitWrite('/r', 'ref-delete', bad)).rejects.toMatchObject({ code: 'denied' })
    expect(calls).toHaveLength(1)
  })

  it('gives worktree add and checkout 120 s, others 15 s', async () => {
    const { calls, fn } = okExec()
    __setExec(fn)
    await runGitWrite('/r', 'worktree-add', ['/p'])
    await runGitWrite('/r', 'checkout', ['x'])
    await runGitWrite('/r', 'worktree-prune', [])
    expect(calls.map((c) => c.opts.timeout)).toEqual([120_000, 120_000, 15_000])
  })

  it('rejects unknown ops', async () => {
    await expect(runGitWrite('/r', 'push' as never, [])).rejects.toMatchObject({ code: 'denied' })
  })
})

describe('validateBranch', () => {
  it('rejects flag-like and malformed names', () => {
    for (const bad of [
      '-x',
      '--output=/tmp/x',
      'a..b',
      'a b',
      '',
      'a~1',
      'a:b',
      'a/',
      'x.lock',
      'a@{1}'
    ]) {
      expect(() => validateBranch(bad), bad).toThrow(GitError)
    }
    try {
      validateBranch('-x')
    } catch (e) {
      expect((e as GitError).code).toBe('denied')
    }
  })

  it('accepts ordinary names', () => {
    expect(validateBranch('feature/中文')).toBe('feature/中文')
    expect(validateBranch('origin/main')).toBe('origin/main')
  })
})

describe('git version', () => {
  beforeEach(() => __setExec(null))

  it('old git counts as missing', async () => {
    __setExec(okExec('git version 2.24.0.windows.1\n').fn)
    expect(await gitVersionOk()).toBe(false)
    expect(await repoState(process.cwd())).toEqual({ kind: 'no_git' })
  })

  it('accepts 2.25 and newer', async () => {
    __setExec(okExec('git version 2.47.1.windows.1\n').fn)
    expect(await gitVersionOk()).toBe(true)
    __setExec(okExec('git version 2.25.0\n').fn)
    expect(await gitVersionOk()).toBe(true)
  })

  it('a missing git is no_git', async () => {
    __setExec((_c, _a, _o, cb) => {
      cb(Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT' }), '', '')
      return undefined
    })
    expect(await gitVersionOk()).toBe(false)
    expect(await repoState(process.cwd())).toEqual({ kind: 'no_git' })
  })

  it('caches the answer', async () => {
    const { calls, fn } = okExec('git version 2.47.1\n')
    __setExec(fn)
    await gitVersionOk()
    await gitVersionOk()
    expect(calls).toHaveLength(1)
  })
})
