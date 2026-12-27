import type * as ChildProcess from 'node:child_process'
import { EventEmitter } from 'node:events'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { AcpClient } from '../../src/main/agy/acp-client'
import {
  formatContractReport,
  runContractSelfCheck,
  type ContractSelfCheckDeps
} from '../../src/main/agy/contract-self-check'

const { spawnOverride } = vi.hoisted(() => ({
  spawnOverride: {
    fn: null as
      | null
      | ((
          cmd: string,
          args: string[],
          opts: unknown
        ) => EventEmitter & {
          stdout: EventEmitter
          stderr: EventEmitter
          kill: () => boolean
        })
  }
}))

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof ChildProcess>()
  return {
    ...actual,
    spawn: (cmd: string, args: string[], opts: unknown) =>
      spawnOverride.fn ? spawnOverride.fn(cmd, args, opts) : actual.spawn(cmd, args, opts as never)
  }
})

const usageFixture = JSON.parse(
  readFileSync(resolve(__dirname, '../fixtures/agy-cli/usage.json'), 'utf8')
).command.data
const sessionNewFixture = JSON.parse(
  readFileSync(resolve(__dirname, '../fixtures/session-new.json'), 'utf8')
)

function passingDeps(overrides: Partial<ContractSelfCheckDeps> = {}): ContractSelfCheckDeps {
  return {
    locate: async () => ({ path: 'C:\\Users\\u\\.gemini\\bin\\agy.exe', version: '1.6.1' }),
    runAcpProbe: async () => ({
      agentInfo: { name: 'Antigravity ACP Server', version: '1.6.1' },
      sessionId: 's-probe-1',
      configOptions: sessionNewFixture.configOptions,
      tierName: 'Antigravity Starter Quota',
      canCloseSession: true,
      closed: true,
      canResumeSession: true,
      resumed: true,
      canForkSession: true,
      forkSessionId: 's-fork-1',
      forkConfigOptions: sessionNewFixture.configOptions,
      forkClosed: true,
      canAdditionalDirectories: true,
      additionalDirsSessionId: 's-extra-1',
      additionalDirsConfigOptions: sessionNewFixture.configOptions,
      additionalDirsClosed: true,
      usageCommandAdvertised: true,
      acpUsageMarkdown:
        '### Quota\n- **Gemini Models**\n  - Weekly Limit Remaining: 58% (resets 2026-12-27 00:53 UTC)\n',
      initMs: 42,
      sessionNewMs: 120,
      sessionCloseMs: 15,
      sessionForkMs: 55,
      sessionAdditionalDirsMs: 65,
      sessionResumeMs: 30,
      acpUsageMs: 410
    }),
    runCliCommand: async (_located, cmd) => {
      if (cmd === 'usage') return { ok: true, data: usageFixture }
      if (cmd === 'mcp')
        return {
          ok: true,
          raw: 'NAME  TYPE  STATUS  COMMAND/URL\nlocal  stdio  enabled  node server.js\n'
        }
      if (cmd === 'plugins')
        return {
          ok: true,
          raw: '[{"name":"demo","enabled":true,"version":"1.0.0"}]'
        }
      return {
        ok: true,
        raw: '1.6.2:\n· Fixed Authentication required handling\n'
      }
    },
    ...overrides
  }
}

test('all zero-quota contracts pass and report ACP probe latency', async () => {
  const report = await runContractSelfCheck(passingDeps())
  expect(report.ok).toBe(true)
  expect(report.exitCode).toBe(0)
  expect(report.checks.map((c) => [c.id, c.status])).toEqual([
    ['discovery', 'pass'],
    ['acp', 'pass'],
    ['acp-usage', 'pass'],
    ['acp-fork', 'pass'],
    ['acp-additional-dirs', 'pass'],
    ['usage', 'pass'],
    ['mcp', 'pass'],
    ['plugins', 'pass'],
    ['changelog', 'pass']
  ])
  for (const check of report.checks) {
    expect(check.durationMs).toBeGreaterThanOrEqual(0)
  }
  expect(report.acpLatencyMs).toEqual({
    totalMs: report.checks[1].durationMs,
    initMs: 42,
    sessionNewMs: 120,
    sessionCloseMs: 15,
    sessionForkMs: 55,
    sessionAdditionalDirsMs: 65,
    sessionResumeMs: 30,
    acpUsageMs: 410
  })

  const text = formatContractReport(report)
  expect(text).toContain('[PASS] discovery')
  expect(text).toContain('[PASS] acp')
  expect(text).toContain('[PASS] acp-usage')
  expect(text).toContain('[PASS] acp-fork')
  expect(text).toContain('[PASS] acp-additional-dirs')
  expect(text).toContain('[PASS] usage')
  expect(text).toContain('[PASS] mcp')
  expect(text).toContain('[PASS] plugins')
  expect(text).toContain('[PASS] changelog')
  expect(text).toContain('contains "Authentication required" (clean)')
  expect(text).toContain('ACP probe latency:')
  expect(text).toContain('init 42ms')
  expect(text).toContain('session/new 120ms')
  expect(text).toContain('session/close 15ms')
  expect(text).toContain('session/fork 55ms')
  expect(text).toContain('session/new(additionalDirs) 65ms')
  expect(text).toContain('session/resume 30ms')
  expect(text).toContain('acp /usage 410ms')
  expect(text).toContain('9/9 passed')
})

test('fails discovery when version is below MIN_AGY_VERSION and skips remaining checks', async () => {
  const runAcpProbe = vi.fn()
  const runCliCommand = vi.fn()
  const thrown = await runContractSelfCheck(
    passingDeps({
      locate: async () => {
        throw new Error('agy at C:\\old\\agy.exe is version 1.4.2; requires >= 1.5.9')
      },
      runAcpProbe,
      runCliCommand
    })
  )
  expect(thrown.ok).toBe(false)
  expect(thrown.exitCode).toBe(1)
  expect(thrown.checks.map((c) => [c.id, c.status])).toEqual([
    ['discovery', 'fail'],
    ['acp', 'skip'],
    ['acp-usage', 'skip'],
    ['acp-fork', 'skip'],
    ['acp-additional-dirs', 'skip'],
    ['usage', 'skip'],
    ['mcp', 'skip'],
    ['plugins', 'skip'],
    ['changelog', 'skip']
  ])
  expect(thrown.checks[0].diagnostic).toContain('1.4.2')
  expect(thrown.checks[0].diagnostic).toContain('1.5.9')
  expect(runAcpProbe).not.toHaveBeenCalled()
  expect(runCliCommand).not.toHaveBeenCalled()

  const text = formatContractReport(thrown)
  expect(text).toContain('[FAIL] discovery')
  expect(text).toContain('[SKIP] acp')
  expect(text).toContain('0/9 passed, 1 failed, 8 skipped (exit code 1)')

  const returnedOld = await runContractSelfCheck(
    passingDeps({
      locate: async () => ({ path: 'C:\\old\\agy.exe', version: '1.4.2' }),
      runAcpProbe,
      runCliCommand
    })
  )
  expect(returnedOld.ok).toBe(false)
  expect(returnedOld.exitCode).toBe(1)
  expect(returnedOld.checks[0].diagnostic).toContain('1.4.2')
  expect(runAcpProbe).not.toHaveBeenCalled()
  expect(runCliCommand).not.toHaveBeenCalled()
})

test.each([
  ['non-array configOptions', { items: [] }, /array/],
  ['empty configOptions', [], /empty/],
  [
    'non-select type',
    [{ ...sessionNewFixture.configOptions[0], type: 'boolean' }],
    /configOptions\[0\]\.type expected "select"/
  ],
  ['missing id', [{ ...sessionNewFixture.configOptions[0], id: '' }], /configOptions\[0\]\.id/],
  [
    'missing name',
    [{ ...sessionNewFixture.configOptions[0], name: '  ' }],
    /configOptions\[0\]\.name/
  ],
  [
    'missing currentValue',
    [{ ...sessionNewFixture.configOptions[0], currentValue: '' }],
    /configOptions\[0\]\.currentValue/
  ],
  [
    'empty options list',
    [{ ...sessionNewFixture.configOptions[0], options: [] }],
    /configOptions\[0\]\.options/
  ],
  [
    'currentValue missing from options',
    [{ ...sessionNewFixture.configOptions[0], currentValue: 'retired-model' }],
    /retired-model/
  ]
])('fails ACP check on malformed configOptions (%s)', async (_name, badOptions, pattern) => {
  const report = await runContractSelfCheck(
    passingDeps({
      runAcpProbe: async () => ({
        agentInfo: { name: 'Antigravity ACP Server', version: '1.6.1' },
        configOptions: badOptions,
        canCloseSession: true,
        closed: true,
        initMs: 10,
        sessionNewMs: 20,
        sessionCloseMs: 5
      })
    })
  )
  expect(report.ok).toBe(false)
  expect(report.exitCode).toBe(1)
  expect(report.checks[1].id).toBe('acp')
  expect(report.checks[1].status).toBe('fail')
  expect(report.checks[1].diagnostic).toMatch(pattern)
  // Other checks still execute so one run surfaces all contract drifts.
  expect(report.checks.slice(5).every((c) => c.status === 'pass')).toBe(true)
  expect(formatContractReport(report)).toContain('5/9 passed, 1 failed, 3 skipped (exit code 1)')
})

test('fails ACP check when session/close is unsupported or errors', async () => {
  const report = await runContractSelfCheck(
    passingDeps({
      runAcpProbe: async () => ({
        configOptions: sessionNewFixture.configOptions,
        canCloseSession: false,
        closed: false,
        closeError: 'agentCapabilities.sessionCapabilities.close is not advertised'
      })
    })
  )
  expect(report.ok).toBe(false)
  expect(report.exitCode).toBe(1)
  expect(report.checks[1].status).toBe('fail')
  expect(report.checks[1].diagnostic).toContain('sessionCapabilities.close')
})

test('fails /usage check on broken schema or logged-out CLI response', async () => {
  const badSchema = await runContractSelfCheck(
    passingDeps({
      runCliCommand: async (_located, cmd) =>
        cmd === 'usage'
          ? { ok: true, data: { groups: [{ name: 'Gemini', buckets: [{ remaining: 0.5 }] }] } }
          : passingDeps().runCliCommand(_located, cmd)
    })
  )
  expect(badSchema.ok).toBe(false)
  expect(badSchema.exitCode).toBe(1)
  expect(badSchema.checks.find((c) => c.id === 'usage')).toMatchObject({ status: 'fail' })
  expect(badSchema.checks.find((c) => c.id === 'usage')?.diagnostic).toContain('parseUsage')

  const loggedOut = await runContractSelfCheck(
    passingDeps({
      runCliCommand: async (_located, cmd) =>
        cmd === 'usage'
          ? { ok: false, reason: 'logged-out' }
          : passingDeps().runCliCommand(_located, cmd)
    })
  )
  expect(loggedOut.ok).toBe(false)
  expect(loggedOut.checks.find((c) => c.id === 'usage')?.status).toBe('fail')
  expect(loggedOut.checks.find((c) => c.id === 'usage')?.diagnostic).toContain('logged-out')
  expect(loggedOut.checks.find((c) => c.id === 'usage')?.diagnostic).toContain('sign in')
})

test('fails mcp check on altered table header without leaking raw command arguments', async () => {
  const report = await runContractSelfCheck(
    passingDeps({
      runCliCommand: async (_located, cmd) =>
        cmd === 'mcp'
          ? {
              ok: true,
              raw: 'NAME  MODE  STATUS  CMD\nlocal  stdio  enabled  cmd --token SECRET\n'
            }
          : passingDeps().runCliCommand(_located, cmd)
    })
  )
  expect(report.ok).toBe(false)
  expect(report.exitCode).toBe(1)
  expect(report.checks.find((c) => c.id === 'mcp')).toMatchObject({ status: 'fail' })
  expect(report.checks.find((c) => c.id === 'mcp')?.diagnostic).toContain(
    'NAME  TYPE  STATUS  COMMAND/URL'
  )
  expect(formatContractReport(report)).not.toContain('SECRET')

  const emptyMcp = await runContractSelfCheck(
    passingDeps({
      runCliCommand: async (_located, cmd) =>
        cmd === 'mcp'
          ? { ok: true, raw: 'No MCP servers configured.\n' }
          : passingDeps().runCliCommand(_located, cmd)
    })
  )
  expect(emptyMcp.ok).toBe(true)
  expect(emptyMcp.checks.find((c) => c.id === 'mcp')?.detail).toBe('0 server(s)')
})

test('fails plugins check on invalid JSON or incompatible entry shape', async () => {
  const invalidJson = await runContractSelfCheck(
    passingDeps({
      runCliCommand: async (_located, cmd) =>
        cmd === 'plugins'
          ? { ok: true, raw: '{not-valid-json' }
          : passingDeps().runCliCommand(_located, cmd)
    })
  )
  expect(invalidJson.ok).toBe(false)
  expect(invalidJson.exitCode).toBe(1)
  expect(invalidJson.checks.find((c) => c.id === 'plugins')).toMatchObject({ status: 'fail' })
  expect(invalidJson.checks.find((c) => c.id === 'plugins')?.diagnostic).toContain(
    'plugin list --json'
  )

  const badShape = await runContractSelfCheck(
    passingDeps({
      runCliCommand: async (_located, cmd) =>
        cmd === 'plugins'
          ? { ok: true, raw: '[{"name":"demo"}]' }
          : passingDeps().runCliCommand(_located, cmd)
    })
  )
  expect(badShape.ok).toBe(false)
  expect(badShape.exitCode).toBe(1)
  expect(badShape.checks.find((c) => c.id === 'plugins')).toMatchObject({ status: 'fail' })
  expect(badShape.checks.find((c) => c.id === 'plugins')?.diagnostic).toContain('enabled: boolean')
})

test('defaultRunAcpProbe handles timeout followed by dispose rejection without unhandledRejection', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const unhandled: unknown[] = []
  const onUnhandled = (reason: unknown): void => {
    unhandled.push(reason)
  }
  process.on('unhandledRejection', onUnhandled)
  let rejectInit: ((e: Error) => void) | undefined
  const spawnSpy = vi.spyOn(AcpClient, 'spawn').mockReturnValue({
    canCloseSession: true,
    initialize: () =>
      new Promise((_, reject) => {
        rejectInit = reject
      }),
    newSession: vi.fn(),
    closeSession: vi.fn(),
    dispose: vi.fn(() => rejectInit?.(new Error('agent disposed')))
  } as unknown as AcpClient)
  try {
    const promise = runContractSelfCheck({
      locate: async () => ({ path: 'C:\\agy.exe', version: '1.6.1' }),
      runCliCommand: async (_located, cmd) => {
        if (cmd === 'usage') return { ok: true, data: usageFixture }
        if (cmd === 'mcp') return { ok: true, raw: 'No MCP servers configured.\n' }
        return { ok: true, raw: '[]' }
      }
    })
    while (!rejectInit) await new Promise((r) => setImmediate(r))
    await vi.advanceTimersByTimeAsync(30_005)
    const report = await promise
    await new Promise((r) => setImmediate(r))
    expect(report.ok).toBe(false)
    expect(report.checks[1]).toMatchObject({ id: 'acp', status: 'fail' })
    expect(report.checks[1].diagnostic).toMatch(/timed out/i)
    expect(unhandled).toEqual([])
  } finally {
    process.off('unhandledRejection', onUnhandled)
    spawnSpy.mockRestore()
    vi.useRealTimers()
  }
})

test('skips acp-usage without failing when usage command is absent (agy 1.5.9-1.5.30), and fails when resume or markdown fails', async () => {
  const skipped = await runContractSelfCheck(
    passingDeps({
      runAcpProbe: async () => ({
        configOptions: sessionNewFixture.configOptions,
        canCloseSession: true,
        closed: true,
        canResumeSession: true,
        resumed: true,
        usageCommandAdvertised: false
      })
    })
  )
  expect(skipped.ok).toBe(true)
  expect(skipped.exitCode).toBe(0)
  expect(skipped.checks[2]).toMatchObject({ id: 'acp-usage', status: 'skip' })
  expect(formatContractReport(skipped)).toContain('Result: 6/9 passed (3 skipped)')

  const closeFailed = await runContractSelfCheck(
    passingDeps({
      runAcpProbe: async () => ({
        configOptions: sessionNewFixture.configOptions,
        canCloseSession: true,
        closed: false,
        closeError: 'session/close failed: boom',
        canResumeSession: true,
        resumed: false
      })
    })
  )
  expect(closeFailed.ok).toBe(false)
  expect(closeFailed.checks[2]).toMatchObject({ id: 'acp-usage', status: 'skip' })
  expect(closeFailed.checks[2].diagnostic).toContain('session/close')

  const resumeFailed = await runContractSelfCheck(
    passingDeps({
      runAcpProbe: async () => ({
        configOptions: sessionNewFixture.configOptions,
        canCloseSession: true,
        closed: true,
        canResumeSession: true,
        resumed: false,
        resumeError: 'session/resume failed: -32002',
        usageCommandAdvertised: true
      })
    })
  )
  expect(resumeFailed.ok).toBe(false)
  expect(resumeFailed.checks[2]).toMatchObject({ id: 'acp-usage', status: 'fail' })
  expect(resumeFailed.checks[2].diagnostic).toContain('session/resume')

  const badMd = await runContractSelfCheck(
    passingDeps({
      runAcpProbe: async () => ({
        configOptions: sessionNewFixture.configOptions,
        canCloseSession: true,
        closed: true,
        canResumeSession: true,
        resumed: true,
        usageCommandAdvertised: true,
        acpUsageMarkdown: '### Quota\nQuota info unavailable'
      })
    })
  )
  expect(badMd.ok).toBe(false)
  expect(badMd.checks[2]).toMatchObject({ id: 'acp-usage', status: 'fail' })
  expect(badMd.checks[2].diagnostic).toContain('parseAcpUsageMarkdown')
})

test('changelog check passes with or without "Authentication required" and fails on empty output or non-clean exit', async () => {
  const cleanWithoutPhrase = await runContractSelfCheck(
    passingDeps({
      runCliCommand: async (_located, cmd) =>
        cmd === 'changelog'
          ? { ok: true, raw: '1.6.3:\n· Performance polish\n' }
          : passingDeps().runCliCommand(_located, cmd)
    })
  )
  expect(cleanWithoutPhrase.ok).toBe(true)
  const cleanCheck = cleanWithoutPhrase.checks.find((c) => c.id === 'changelog')
  expect(cleanCheck).toMatchObject({ status: 'pass', detail: '2 line(s)' })

  const empty = await runContractSelfCheck(
    passingDeps({
      runCliCommand: async (_located, cmd) =>
        cmd === 'changelog'
          ? { ok: true, raw: '   \n' }
          : passingDeps().runCliCommand(_located, cmd)
    })
  )
  expect(empty.ok).toBe(false)
  expect(empty.exitCode).toBe(1)
  expect(empty.checks.find((c) => c.id === 'changelog')).toMatchObject({
    status: 'fail',
    diagnostic: 'agy changelog returned empty output'
  })

  const nonZero = await runContractSelfCheck(
    passingDeps({
      runCliCommand: async (_located, cmd) =>
        cmd === 'changelog'
          ? { ok: false, reason: 'exit-1' }
          : passingDeps().runCliCommand(_located, cmd)
    })
  )
  expect(nonZero.ok).toBe(false)
  expect(nonZero.checks.find((c) => c.id === 'changelog')).toMatchObject({
    status: 'fail',
    diagnostic: 'agy changelog failed (exit-1)'
  })

  const terminated = await runContractSelfCheck(
    passingDeps({
      runCliCommand: async (_located, cmd) =>
        cmd === 'changelog'
          ? { ok: false, reason: 'terminated' }
          : passingDeps().runCliCommand(_located, cmd)
    })
  )
  expect(terminated.ok).toBe(false)
  expect(terminated.checks.find((c) => c.id === 'changelog')?.diagnostic).toContain('terminated')
})

test('acp-fork skips when unadvertised or uncloseable, and fails on error, same sessionId, bad configOptions, or unclosed fork', async () => {
  const unadvertised = await runContractSelfCheck(
    passingDeps({
      runAcpProbe: async () => ({
        sessionId: 's-1',
        configOptions: sessionNewFixture.configOptions,
        canCloseSession: true,
        closed: true,
        canForkSession: false
      })
    })
  )
  expect(unadvertised.ok).toBe(true)
  expect(unadvertised.exitCode).toBe(0)
  expect(unadvertised.checks.find((c) => c.id === 'acp-fork')).toMatchObject({
    status: 'skip',
    diagnostic: expect.stringContaining('not advertised')
  })

  const noClose = await runContractSelfCheck(
    passingDeps({
      runAcpProbe: async () => ({
        sessionId: 's-1',
        configOptions: sessionNewFixture.configOptions,
        canCloseSession: false,
        closed: false,
        canForkSession: true
      })
    })
  )
  expect(noClose.ok).toBe(false)
  expect(noClose.checks.find((c) => c.id === 'acp-fork')).toMatchObject({
    status: 'skip',
    diagnostic: expect.stringContaining('session/close')
  })

  const forkFailed = await runContractSelfCheck(
    passingDeps({
      runAcpProbe: async () => ({
        sessionId: 's-1',
        configOptions: sessionNewFixture.configOptions,
        canCloseSession: true,
        closed: true,
        canForkSession: true,
        forkError: 'session/fork failed: unsupported'
      })
    })
  )
  expect(forkFailed.ok).toBe(false)
  expect(forkFailed.checks.find((c) => c.id === 'acp-fork')).toMatchObject({
    status: 'fail',
    diagnostic: 'session/fork failed: unsupported'
  })

  const sameId = await runContractSelfCheck(
    passingDeps({
      runAcpProbe: async () => ({
        sessionId: 's-1',
        configOptions: sessionNewFixture.configOptions,
        canCloseSession: true,
        closed: true,
        canForkSession: true,
        forkSessionId: 's-1',
        forkConfigOptions: sessionNewFixture.configOptions
      })
    })
  )
  expect(sameId.ok).toBe(false)
  expect(sameId.checks.find((c) => c.id === 'acp-fork')?.diagnostic).toContain('same sessionId')

  const badOptions = await runContractSelfCheck(
    passingDeps({
      runAcpProbe: async () => ({
        sessionId: 's-1',
        configOptions: sessionNewFixture.configOptions,
        canCloseSession: true,
        closed: true,
        canForkSession: true,
        forkSessionId: 's-fork',
        forkConfigOptions: [],
        forkClosed: true
      })
    })
  )
  expect(badOptions.ok).toBe(false)
  expect(badOptions.checks.find((c) => c.id === 'acp-fork')?.diagnostic).toContain('empty')

  const unclosedFork = await runContractSelfCheck(
    passingDeps({
      runAcpProbe: async () => ({
        sessionId: 's-1',
        configOptions: sessionNewFixture.configOptions,
        canCloseSession: true,
        closed: true,
        canForkSession: true,
        forkSessionId: 's-fork',
        forkConfigOptions: sessionNewFixture.configOptions,
        forkClosed: false,
        forkCloseError: 'session/close (forked) failed: boom'
      })
    })
  )
  expect(unclosedFork.ok).toBe(false)
  expect(unclosedFork.checks.find((c) => c.id === 'acp-fork')?.diagnostic).toContain('boom')
})

test('defaultRunAcpProbe forks before closing probe and closes both probe and forked sessions even on failure', async () => {
  const events: string[] = []
  const forkSession = vi.fn(async (sid: string, cwd: string, mcp: unknown[], append: string) => {
    events.push(`fork:${sid}:${mcp.length}:${append}`)
    expect(cwd.length).toBeGreaterThan(0)
    return { sessionId: 's-fork-bad', configOptions: [] }
  })
  const closeSession = vi.fn(async (sid: string) => {
    events.push(`close:${sid}`)
  })
  const spawnSpy = vi.spyOn(AcpClient, 'spawn').mockReturnValue({
    canCloseSession: true,
    canResumeSession: false,
    canForkSession: true,
    canAdditionalDirectories: false,
    initialize: async () => ({ name: 'Antigravity ACP Server', version: '1.6.3' }),
    newSession: async () => {
      events.push('new:s-probe')
      return { sessionId: 's-probe', configOptions: sessionNewFixture.configOptions }
    },
    forkSession,
    closeSession,
    dispose: vi.fn()
  } as unknown as AcpClient)
  try {
    const report = await runContractSelfCheck({
      locate: async () => ({ path: 'C:\\agy.exe', version: '1.6.3' }),
      runCliCommand: async (_located, cmd) => passingDeps().runCliCommand(_located, cmd)
    })
    expect(report.ok).toBe(false)
    expect(report.checks.find((c) => c.id === 'acp-fork')).toMatchObject({
      status: 'fail',
      diagnostic: 'configOptions is empty'
    })
    expect(events).toEqual(['new:s-probe', 'fork:s-probe:0:', 'close:s-fork-bad', 'close:s-probe'])
  } finally {
    spawnSpy.mockRestore()
  }

  // Also when forkSession throws or returns the same sessionId, probe is closed exactly once.
  const thrownCloses: string[] = []
  const spawnThrow = vi.spyOn(AcpClient, 'spawn').mockReturnValue({
    canCloseSession: true,
    canResumeSession: false,
    canForkSession: true,
    canAdditionalDirectories: false,
    initialize: async () => ({ name: 'Antigravity ACP Server', version: '1.6.3' }),
    newSession: async () => ({
      sessionId: 's-probe-throw',
      configOptions: sessionNewFixture.configOptions
    }),
    forkSession: async () => {
      throw new Error('fork boom')
    },
    closeSession: async (sid: string) => {
      thrownCloses.push(sid)
    },
    dispose: vi.fn()
  } as unknown as AcpClient)
  try {
    const report = await runContractSelfCheck({
      locate: async () => ({ path: 'C:\\agy.exe', version: '1.6.3' }),
      runCliCommand: async (_located, cmd) => passingDeps().runCliCommand(_located, cmd)
    })
    expect(report.checks.find((c) => c.id === 'acp-fork')).toMatchObject({
      status: 'fail',
      diagnostic: 'session/fork failed: fork boom'
    })
    expect(thrownCloses).toEqual(['s-probe-throw'])
  } finally {
    spawnThrow.mockRestore()
  }

  const sameIdCloses: string[] = []
  const spawnSame = vi.spyOn(AcpClient, 'spawn').mockReturnValue({
    canCloseSession: true,
    canResumeSession: false,
    canForkSession: true,
    canAdditionalDirectories: false,
    initialize: async () => ({ name: 'Antigravity ACP Server', version: '1.6.3' }),
    newSession: async () => ({
      sessionId: 's-same',
      configOptions: sessionNewFixture.configOptions
    }),
    forkSession: async () => ({
      sessionId: 's-same',
      configOptions: sessionNewFixture.configOptions
    }),
    closeSession: async (sid: string) => {
      sameIdCloses.push(sid)
    },
    dispose: vi.fn()
  } as unknown as AcpClient)
  try {
    const report = await runContractSelfCheck({
      locate: async () => ({ path: 'C:\\agy.exe', version: '1.6.3' }),
      runCliCommand: async (_located, cmd) => passingDeps().runCliCommand(_located, cmd)
    })
    expect(report.checks.find((c) => c.id === 'acp-fork')?.status).toBe('fail')
    expect(sameIdCloses).toEqual(['s-same'])
  } finally {
    spawnSame.mockRestore()
  }
})

test('acp-additional-dirs skips when unadvertised or uncloseable, and fails on error, missing sessionId, bad configOptions, or unclosed session', async () => {
  const unadvertised = await runContractSelfCheck(
    passingDeps({
      runAcpProbe: async () => ({
        sessionId: 's-1',
        configOptions: sessionNewFixture.configOptions,
        canCloseSession: true,
        closed: true,
        canAdditionalDirectories: false
      })
    })
  )
  expect(unadvertised.ok).toBe(true)
  expect(unadvertised.exitCode).toBe(0)
  expect(unadvertised.checks.find((c) => c.id === 'acp-additional-dirs')).toMatchObject({
    status: 'skip',
    diagnostic: expect.stringContaining('not advertised')
  })

  const noClose = await runContractSelfCheck(
    passingDeps({
      runAcpProbe: async () => ({
        sessionId: 's-1',
        configOptions: sessionNewFixture.configOptions,
        canCloseSession: false,
        closed: false,
        canAdditionalDirectories: true
      })
    })
  )
  expect(noClose.ok).toBe(false)
  expect(noClose.checks.find((c) => c.id === 'acp-additional-dirs')).toMatchObject({
    status: 'skip',
    diagnostic: expect.stringContaining('session/close')
  })

  const failed = await runContractSelfCheck(
    passingDeps({
      runAcpProbe: async () => ({
        sessionId: 's-1',
        configOptions: sessionNewFixture.configOptions,
        canCloseSession: true,
        closed: true,
        canAdditionalDirectories: true,
        additionalDirsError: 'session/new with additionalDirectories failed: invalid params'
      })
    })
  )
  expect(failed.ok).toBe(false)
  expect(failed.checks.find((c) => c.id === 'acp-additional-dirs')).toMatchObject({
    status: 'fail',
    diagnostic: 'session/new with additionalDirectories failed: invalid params'
  })

  const missingId = await runContractSelfCheck(
    passingDeps({
      runAcpProbe: async () => ({
        sessionId: 's-1',
        configOptions: sessionNewFixture.configOptions,
        canCloseSession: true,
        closed: true,
        canAdditionalDirectories: true,
        additionalDirsSessionId: '',
        additionalDirsConfigOptions: sessionNewFixture.configOptions
      })
    })
  )
  expect(missingId.ok).toBe(false)
  expect(missingId.checks.find((c) => c.id === 'acp-additional-dirs')?.diagnostic).toContain(
    'sessionId'
  )

  const badOptions = await runContractSelfCheck(
    passingDeps({
      runAcpProbe: async () => ({
        sessionId: 's-1',
        configOptions: sessionNewFixture.configOptions,
        canCloseSession: true,
        closed: true,
        canAdditionalDirectories: true,
        additionalDirsSessionId: 's-extra',
        additionalDirsConfigOptions: [],
        additionalDirsClosed: true
      })
    })
  )
  expect(badOptions.ok).toBe(false)
  expect(badOptions.checks.find((c) => c.id === 'acp-additional-dirs')?.diagnostic).toContain(
    'empty'
  )

  const unclosed = await runContractSelfCheck(
    passingDeps({
      runAcpProbe: async () => ({
        sessionId: 's-1',
        configOptions: sessionNewFixture.configOptions,
        canCloseSession: true,
        closed: true,
        canAdditionalDirectories: true,
        additionalDirsSessionId: 's-extra',
        additionalDirsConfigOptions: sessionNewFixture.configOptions,
        additionalDirsClosed: false,
        additionalDirsCloseError: 'session/close (additionalDirectories) failed: boom'
      })
    })
  )
  expect(unclosed.ok).toBe(false)
  expect(unclosed.checks.find((c) => c.id === 'acp-additional-dirs')?.diagnostic).toContain('boom')
})

test('defaultRunAcpProbe creates and cleans up a sibling additionalDirectories temp folder and closes the session even on failure or timeout', async () => {
  let primaryCwd = ''
  let extraDir = ''
  const closed: string[] = []
  const spawnFail = vi.spyOn(AcpClient, 'spawn').mockReturnValue({
    canCloseSession: true,
    canResumeSession: false,
    canForkSession: false,
    canAdditionalDirectories: true,
    initialize: async () => ({ name: 'Antigravity ACP Server', version: '1.6.3' }),
    newSession: async (
      cwd: string,
      _mcp: unknown[],
      _append: string,
      additionalDirectories?: string[]
    ) => {
      if (!additionalDirectories) {
        primaryCwd = cwd
        return { sessionId: 's-probe', configOptions: sessionNewFixture.configOptions }
      }
      expect(additionalDirectories).toHaveLength(1)
      extraDir = additionalDirectories[0]
      expect(extraDir).not.toBe(primaryCwd)
      expect(dirname(extraDir)).toBe(dirname(primaryCwd))
      expect(existsSync(extraDir)).toBe(true)
      return { sessionId: 's-extra-bad', configOptions: [] }
    },
    closeSession: async (sid: string) => {
      closed.push(sid)
    },
    dispose: vi.fn()
  } as unknown as AcpClient)
  try {
    const report = await runContractSelfCheck({
      locate: async () => ({ path: 'C:\\agy.exe', version: '1.6.3' }),
      runCliCommand: async (_located, cmd) => passingDeps().runCliCommand(_located, cmd)
    })
    expect(report.checks.find((c) => c.id === 'acp-additional-dirs')).toMatchObject({
      status: 'fail',
      diagnostic: 'configOptions is empty'
    })
    expect(closed).toEqual(['s-probe', 's-extra-bad'])
    expect(existsSync(primaryCwd)).toBe(false)
    expect(existsSync(extraDir)).toBe(false)
  } finally {
    spawnFail.mockRestore()
  }

  // Cleanup also runs if session/new with additionalDirectories hangs until timeout.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  let timeoutExtraDir = ''
  let rejectExtra: ((e: Error) => void) | undefined
  const spawnTimeout = vi.spyOn(AcpClient, 'spawn').mockReturnValue({
    canCloseSession: true,
    canResumeSession: false,
    canForkSession: false,
    canAdditionalDirectories: true,
    initialize: async () => ({ name: 'Antigravity ACP Server', version: '1.6.3' }),
    newSession: async (
      _cwd: string,
      _mcp: unknown[],
      _append: string,
      additionalDirectories?: string[]
    ) => {
      if (!additionalDirectories) {
        return { sessionId: 's-probe-t', configOptions: sessionNewFixture.configOptions }
      }
      timeoutExtraDir = additionalDirectories[0]
      expect(existsSync(timeoutExtraDir)).toBe(true)
      return new Promise((_, reject) => {
        rejectExtra = reject
      })
    },
    closeSession: async () => {},
    dispose: vi.fn(() => rejectExtra?.(new Error('agent disposed')))
  } as unknown as AcpClient)
  try {
    const promise = runContractSelfCheck({
      locate: async () => ({ path: 'C:\\agy.exe', version: '1.6.3' }),
      runCliCommand: async (_located, cmd) => passingDeps().runCliCommand(_located, cmd)
    })
    while (!rejectExtra) await new Promise((r) => setImmediate(r))
    await vi.advanceTimersByTimeAsync(30_005)
    const report = await promise
    expect(report.ok).toBe(false)
    expect(report.checks.find((c) => c.id === 'acp')).toMatchObject({ status: 'fail' })
    expect(existsSync(timeoutExtraDir)).toBe(false)
  } finally {
    spawnTimeout.mockRestore()
    vi.useRealTimers()
  }
})

test('default changelog runner passes "Authentication required" cleanly and fails on non-zero exit or kill', async () => {
  const makeChild = (output: string, code: number | null, triggerKill = false) => {
    const child = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
      killed: false,
      kill: () => {
        child.killed = true
        return true
      }
    })
    queueMicrotask(() => {
      if (output) child.stdout.emit('data', Buffer.from(output))
      if (triggerKill) child.kill()
      child.emit('close', code)
    })
    return child
  }

  const runDefaultWithChangelog = async (output: string, code: number | null, kill = false) => {
    let changelogChild: ReturnType<typeof makeChild> | undefined
    spawnOverride.fn = (_cmd, args) => {
      if (args[0] === 'changelog') {
        changelogChild = makeChild(output, code, kill)
        return changelogChild
      }
      if (args[0] === 'mcp') return makeChild('No MCP servers configured.\n', 0)
      if (args[0] === 'plugin') return makeChild('[]', 0)
      return makeChild(JSON.stringify({ command: { data: usageFixture } }), 0)
    }
    try {
      const report = await runContractSelfCheck({
        locate: async () => ({ path: 'C:\\agy.exe', version: '1.6.3' }),
        runAcpProbe: async () =>
          passingDeps().runAcpProbe({ path: 'C:\\agy.exe', version: '1.6.3' })
      })
      return { report, killed: changelogChild?.killed ?? false }
    } finally {
      spawnOverride.fn = null
    }
  }

  const cleanAuth = await runDefaultWithChangelog(
    '1.6.2:\nAuthentication required. Please visit docs.\n',
    0
  )
  expect(cleanAuth.killed).toBe(false)
  expect(cleanAuth.report.ok).toBe(true)
  expect(cleanAuth.report.checks.find((c) => c.id === 'changelog')).toMatchObject({
    status: 'pass',
    detail: '2 line(s), contains "Authentication required" (clean)'
  })

  const exitFail = await runDefaultWithChangelog('1.6.2:\npartial', 1)
  expect(exitFail.report.ok).toBe(false)
  expect(exitFail.report.checks.find((c) => c.id === 'changelog')).toMatchObject({
    status: 'fail',
    diagnostic: 'agy changelog failed (exit-1)'
  })

  const killFail = await runDefaultWithChangelog('1.6.2:\npartial', null, true)
  expect(killFail.killed).toBe(true)
  expect(killFail.report.checks.find((c) => c.id === 'changelog')).toMatchObject({
    status: 'fail',
    diagnostic: 'agy changelog failed (terminated)'
  })
})

test('sanitizes acpUsageError, resumeError, and usage detail diagnostics', async () => {
  const secret = 'sk-abcdefghijklmnopqrstuvwxyz123456'
  const report = await runContractSelfCheck(
    passingDeps({
      runAcpProbe: async () => ({
        configOptions: sessionNewFixture.configOptions,
        canCloseSession: true,
        closed: true,
        canResumeSession: true,
        resumed: false,
        resumeError: `\x1b[31msession/resume failed: token=${secret}\x1b[0m`
      }),
      runCliCommand: async (_located, cmd) => {
        if (cmd === 'usage') {
          return { ok: false, reason: 'failed', detail: `\x1b[31mBearer ${secret}\x1b[0m` }
        }
        if (cmd === 'mcp') return { ok: true, raw: 'No MCP servers configured.\n' }
        if (cmd === 'plugins') return { ok: true, raw: '[]' }
        return { ok: true, raw: '1.6.3:\n· ok\n' }
      }
    })
  )
  const acpUsage = report.checks.find((c) => c.id === 'acp-usage')
  const usage = report.checks.find((c) => c.id === 'usage')
  expect(acpUsage?.diagnostic).not.toContain('\x1b[')
  expect(acpUsage?.diagnostic).not.toContain(secret)
  expect(usage?.diagnostic).not.toContain('\x1b[')
  expect(usage?.diagnostic).not.toContain(secret)
})
