import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { AcpClient } from '../../src/main/agy/acp-client'
import {
  formatContractReport,
  runContractSelfCheck,
  type ContractSelfCheckDeps
} from '../../src/main/agy/contract-self-check'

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
      configOptions: sessionNewFixture.configOptions,
      tierName: 'Antigravity Starter Quota',
      canCloseSession: true,
      closed: true,
      canResumeSession: true,
      resumed: true,
      usageCommandAdvertised: true,
      acpUsageMarkdown:
        '### Quota\n- **Gemini Models**\n  - Weekly Limit Remaining: 58% (resets 2026-12-27 00:53 UTC)\n',
      initMs: 42,
      sessionNewMs: 120,
      sessionCloseMs: 15,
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
      return {
        ok: true,
        raw: '[{"name":"demo","enabled":true,"version":"1.0.0"}]'
      }
    },
    ...overrides
  }
}

test('all six zero-quota contracts pass and report ACP probe latency', async () => {
  const report = await runContractSelfCheck(passingDeps())
  expect(report.ok).toBe(true)
  expect(report.exitCode).toBe(0)
  expect(report.checks.map((c) => [c.id, c.status])).toEqual([
    ['discovery', 'pass'],
    ['acp', 'pass'],
    ['acp-usage', 'pass'],
    ['usage', 'pass'],
    ['mcp', 'pass'],
    ['plugins', 'pass']
  ])
  for (const check of report.checks) {
    expect(check.durationMs).toBeGreaterThanOrEqual(0)
  }
  expect(report.acpLatencyMs).toEqual({
    totalMs: report.checks[1].durationMs,
    initMs: 42,
    sessionNewMs: 120,
    sessionCloseMs: 15,
    sessionResumeMs: 30,
    acpUsageMs: 410
  })

  const text = formatContractReport(report)
  expect(text).toContain('[PASS] discovery')
  expect(text).toContain('[PASS] acp')
  expect(text).toContain('[PASS] acp-usage')
  expect(text).toContain('[PASS] usage')
  expect(text).toContain('[PASS] mcp')
  expect(text).toContain('[PASS] plugins')
  expect(text).toContain('ACP probe latency:')
  expect(text).toContain('init 42ms')
  expect(text).toContain('session/new 120ms')
  expect(text).toContain('session/close 15ms')
  expect(text).toContain('session/resume 30ms')
  expect(text).toContain('acp /usage 410ms')
  expect(text).toContain('6/6 passed')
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
    ['usage', 'skip'],
    ['mcp', 'skip'],
    ['plugins', 'skip']
  ])
  expect(thrown.checks[0].diagnostic).toContain('1.4.2')
  expect(thrown.checks[0].diagnostic).toContain('1.5.9')
  expect(runAcpProbe).not.toHaveBeenCalled()
  expect(runCliCommand).not.toHaveBeenCalled()

  const text = formatContractReport(thrown)
  expect(text).toContain('[FAIL] discovery')
  expect(text).toContain('[SKIP] acp')
  expect(text).toContain('0/6 passed, 1 failed, 5 skipped (exit code 1)')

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
  expect(report.checks.slice(3).every((c) => c.status === 'pass')).toBe(true)
  expect(formatContractReport(report)).toContain('4/6 passed, 1 failed, 1 skipped (exit code 1)')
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
  expect(badSchema.checks[3]).toMatchObject({ id: 'usage', status: 'fail' })
  expect(badSchema.checks[3].diagnostic).toContain('parseUsage')

  const loggedOut = await runContractSelfCheck(
    passingDeps({
      runCliCommand: async (_located, cmd) =>
        cmd === 'usage'
          ? { ok: false, reason: 'logged-out' }
          : passingDeps().runCliCommand(_located, cmd)
    })
  )
  expect(loggedOut.ok).toBe(false)
  expect(loggedOut.checks[3].status).toBe('fail')
  expect(loggedOut.checks[3].diagnostic).toContain('logged-out')
  expect(loggedOut.checks[3].diagnostic).toContain('sign in')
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
  expect(report.checks[4]).toMatchObject({ id: 'mcp', status: 'fail' })
  expect(report.checks[4].diagnostic).toContain('NAME  TYPE  STATUS  COMMAND/URL')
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
  expect(emptyMcp.checks[4].detail).toBe('0 server(s)')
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
  expect(invalidJson.checks[5]).toMatchObject({ id: 'plugins', status: 'fail' })
  expect(invalidJson.checks[5].diagnostic).toContain('plugin list --json')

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
  expect(badShape.checks[5]).toMatchObject({ id: 'plugins', status: 'fail' })
  expect(badShape.checks[5].diagnostic).toContain('enabled: boolean')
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
  expect(formatContractReport(skipped)).toContain('Result: 5/6 passed (1 skipped)')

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
