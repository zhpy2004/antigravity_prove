import { spawn as nodeSpawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { parseAcpUsageMarkdown, parseUsage } from '../../shared/agy-cli-data'
import { maskText } from '../mcp-mask'
import { AcpClient } from './acp-client'
import { AgyCli, parseMcpList, parsePluginList } from './agy-cli'
import { isVersionAtLeast, locateAgy, MIN_AGY_VERSION, type LocatedAgy } from './locate'

export type ContractCheckId =
  | 'discovery'
  | 'acp'
  | 'acp-usage'
  | 'acp-fork'
  | 'acp-additional-dirs'
  | 'usage'
  | 'mcp'
  | 'plugins'
  | 'changelog'
export type ContractCheckStatus = 'pass' | 'fail' | 'skip'
export type ContractCliCommand = 'usage' | 'mcp' | 'plugins' | 'changelog'

export interface ContractCheckResult {
  id: ContractCheckId
  label: string
  status: ContractCheckStatus
  durationMs: number
  detail?: string
  diagnostic?: string
}

export interface AcpProbeResult {
  agentInfo?: { name?: string; version?: string }
  sessionId?: string
  configOptions: unknown
  tierName?: string
  canCloseSession: boolean
  closed: boolean
  closeError?: string
  canResumeSession?: boolean
  resumed?: boolean
  resumeError?: string
  canForkSession?: boolean
  forkSessionId?: string
  forkConfigOptions?: unknown
  forkError?: string
  forkClosed?: boolean
  forkCloseError?: string
  canAdditionalDirectories?: boolean
  additionalDirsSessionId?: string
  additionalDirsConfigOptions?: unknown
  additionalDirsError?: string
  additionalDirsClosed?: boolean
  additionalDirsCloseError?: string
  usageCommandAdvertised?: boolean
  acpUsageMarkdown?: string
  acpUsageError?: string
  initMs?: number
  sessionNewMs?: number
  sessionCloseMs?: number
  sessionForkMs?: number
  sessionAdditionalDirsMs?: number
  sessionResumeMs?: number
  acpUsageMs?: number
}

export type CliCommandResult =
  { ok: true; data?: unknown; raw?: string } | { ok: false; reason: string; detail?: string }

export interface AcpLatency {
  totalMs: number
  initMs?: number
  sessionNewMs?: number
  sessionCloseMs?: number
  sessionForkMs?: number
  sessionAdditionalDirsMs?: number
  sessionResumeMs?: number
  acpUsageMs?: number
}

export interface ContractSelfCheckReport {
  ok: boolean
  exitCode: 0 | 1
  minVersion: string
  located?: LocatedAgy
  acpLatencyMs?: AcpLatency
  checks: ContractCheckResult[]
}

export interface ContractSelfCheckDeps {
  locate: () => Promise<LocatedAgy>
  runAcpProbe: (located: LocatedAgy) => Promise<AcpProbeResult>
  runCliCommand: (located: LocatedAgy, cmd: ContractCliCommand) => Promise<CliCommandResult>
  now?: () => number
}

const ACP_PROBE_TIMEOUT_MS = 30_000
const ACP_COMMANDS_WAIT_MS = 1_500
const ACP_USAGE_CAPTURE_LIMIT = 64 * 1024

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0
}

function validateConfigOptions(configOptions: unknown): string | null {
  if (!Array.isArray(configOptions)) {
    return `configOptions must be an array, got ${configOptions === null ? 'null' : typeof configOptions}`
  }
  if (configOptions.length === 0) return 'configOptions is empty'
  for (let i = 0; i < configOptions.length; i++) {
    const opt = configOptions[i]
    if (!isPlainObject(opt)) return `configOptions[${i}] must be an object`
    if (opt.type !== undefined && opt.type !== 'select') {
      return `configOptions[${i}].type expected "select", got ${JSON.stringify(opt.type)}`
    }
    if (!isNonEmptyString(opt.id)) return `configOptions[${i}].id must be a non-empty string`
    if (!isNonEmptyString(opt.name)) return `configOptions[${i}].name must be a non-empty string`
    if (!isNonEmptyString(opt.currentValue)) {
      return `configOptions[${i}].currentValue must be a non-empty string`
    }
    if (!Array.isArray(opt.options) || opt.options.length === 0) {
      return `configOptions[${i}].options must be a non-empty array`
    }
    let hasCurrent = false
    for (let j = 0; j < opt.options.length; j++) {
      const choice = opt.options[j]
      if (!isPlainObject(choice)) return `configOptions[${i}].options[${j}] must be an object`
      if (!isNonEmptyString(choice.value)) {
        return `configOptions[${i}].options[${j}].value must be a non-empty string`
      }
      if (!isNonEmptyString(choice.name)) {
        return `configOptions[${i}].options[${j}].name must be a non-empty string`
      }
      if (choice.description !== undefined && typeof choice.description !== 'string') {
        return `configOptions[${i}].options[${j}].description must be a string`
      }
      if (choice.value === opt.currentValue) hasCurrent = true
    }
    if (!hasCurrent) {
      return `configOptions[${i}].currentValue (${JSON.stringify(opt.currentValue)}) is not present in options`
    }
  }
  return null
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

function sanitizeDiagnostic(text: string): string {
  return maskText(stripVTControlCharacters(text)).slice(0, 300)
}

function formatLatencyBreakdown(latency: AcpLatency): string {
  const parts: string[] = []
  if (latency.initMs !== undefined) parts.push(`init ${Math.round(latency.initMs)}ms`)
  if (latency.sessionNewMs !== undefined) {
    parts.push(`session/new ${Math.round(latency.sessionNewMs)}ms`)
  }
  if (latency.sessionCloseMs !== undefined) {
    parts.push(`session/close ${Math.round(latency.sessionCloseMs)}ms`)
  }
  if (latency.sessionForkMs !== undefined) {
    parts.push(`session/fork ${Math.round(latency.sessionForkMs)}ms`)
  }
  if (latency.sessionAdditionalDirsMs !== undefined) {
    parts.push(`session/new(additionalDirs) ${Math.round(latency.sessionAdditionalDirsMs)}ms`)
  }
  if (latency.sessionResumeMs !== undefined) {
    parts.push(`session/resume ${Math.round(latency.sessionResumeMs)}ms`)
  }
  if (latency.acpUsageMs !== undefined) {
    parts.push(`acp /usage ${Math.round(latency.acpUsageMs)}ms`)
  }
  return parts.length > 0
    ? `${Math.round(latency.totalMs)}ms (${parts.join(', ')})`
    : `${Math.round(latency.totalMs)}ms`
}

function defaultRunAcpProbe(now: () => number): (located: LocatedAgy) => Promise<AcpProbeResult> {
  return async (located) => {
    const cwd = await mkdtemp(join(tmpdir(), 'agy-contract-check-'))
    let extraDir: string | undefined
    const client = AcpClient.spawn(located.path, ['acp', '--process-per-session'], { cwd })
    let timer: ReturnType<typeof setTimeout> | undefined
    let timedOut = false
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          timedOut = true
          reject(new Error(`ACP probe timed out after ${ACP_PROBE_TIMEOUT_MS}ms`))
        }, ACP_PROBE_TIMEOUT_MS)
      })
      const run = async (): Promise<AcpProbeResult> => {
        const initStart = now()
        const info = await client.initialize()
        const initMs = now() - initStart

        const newStart = now()
        const init = await client.newSession(cwd, [], '')
        const sessionNewMs = now() - newStart

        let sessionCloseMs: number | undefined
        let closed = false
        let closeError: string | undefined
        let sessionForkMs: number | undefined
        const canForkSession = client.canForkSession === true
        let forkSessionId: string | undefined
        let forkConfigOptions: unknown
        let forkError: string | undefined
        let forkClosed: boolean | undefined
        let forkCloseError: string | undefined
        const canAdditionalDirectories = client.canAdditionalDirectories === true
        let sessionAdditionalDirsMs: number | undefined
        let additionalDirsSessionId: string | undefined
        let additionalDirsConfigOptions: unknown
        let additionalDirsError: string | undefined
        let additionalDirsClosed: boolean | undefined
        let additionalDirsCloseError: string | undefined
        let sessionResumeMs: number | undefined
        let resumed = false
        let resumeError: string | undefined
        let usageCommandAdvertised: boolean | undefined
        let acpUsageMarkdown: string | undefined
        let acpUsageError: string | undefined
        let acpUsageMs: number | undefined

        let probeOpen = Boolean(init.sessionId)
        const closeProbe = async (): Promise<void> => {
          if (!probeOpen || !init.sessionId || timedOut) return
          if (!client.canCloseSession) {
            closeError = 'agentCapabilities.sessionCapabilities.close is not advertised'
            return
          }
          probeOpen = false
          const closeStart = now()
          try {
            await client.closeSession(init.sessionId)
            sessionCloseMs = now() - closeStart
            closed = true
          } catch (e) {
            closeError = `session/close failed: ${sanitizeDiagnostic(errorMessage(e))}`
          }
        }

        try {
          if (!init.sessionId) {
            closeError = 'session/new did not return a sessionId'
          } else if (!client.canCloseSession) {
            closeError = 'agentCapabilities.sessionCapabilities.close is not advertised'
          } else if (canForkSession && !timedOut) {
            const forkStart = now()
            try {
              const forked = await client.forkSession(init.sessionId, cwd, [], '')
              sessionForkMs = now() - forkStart
              forkSessionId = forked.sessionId || undefined
              forkConfigOptions = forked.configOptions
            } catch (e) {
              forkError = `session/fork failed: ${sanitizeDiagnostic(errorMessage(e))}`
            } finally {
              if (forkSessionId && forkSessionId !== init.sessionId && !timedOut) {
                if (!client.canCloseSession) {
                  forkClosed = false
                  forkCloseError = 'agentCapabilities.sessionCapabilities.close is not advertised'
                } else {
                  try {
                    await client.closeSession(forkSessionId)
                    forkClosed = true
                  } catch (e) {
                    forkClosed = false
                    forkCloseError = `session/close (forked) failed: ${sanitizeDiagnostic(errorMessage(e))}`
                  }
                }
              }
            }
          }
        } finally {
          await closeProbe()
        }

        const canResumeSession = client.canResumeSession === true
        if (closed && canResumeSession && init.sessionId && !timedOut) {
          let commandsReceived = false
          let capturing = false
          let captured = ''
          const waiters = new Set<() => void>()
          const notifyWaiters = (): void => {
            for (const done of waiters) done()
            waiters.clear()
          }
          const targetSessionId = init.sessionId
          const onUpdate = (
            sid: string,
            update: { sessionUpdate: string; [k: string]: unknown }
          ): void => {
            if (sid !== targetSessionId) return
            if (
              update.sessionUpdate === 'available_commands_update' &&
              Array.isArray(update.availableCommands)
            ) {
              commandsReceived = true
              usageCommandAdvertised = update.availableCommands.some(
                (c) =>
                  typeof c === 'object' && c !== null && (c as { name?: unknown }).name === 'usage'
              )
              notifyWaiters()
            } else if (update.sessionUpdate === 'agent_message_chunk' && capturing) {
              const content = update.content as { type?: unknown; text?: unknown } | undefined
              if (
                content &&
                (content.type === undefined || content.type === 'text') &&
                typeof content.text === 'string'
              ) {
                const rem = ACP_USAGE_CAPTURE_LIMIT - captured.length
                if (rem > 0) captured += content.text.slice(0, rem)
              }
            }
          }
          const listening = typeof client.on === 'function'
          if (listening) client.on('update', onUpdate)
          const resumeStart = now()
          let needsFinalClose = false
          let waitTimer: ReturnType<typeof setTimeout> | undefined
          try {
            await client.resumeSession(init.sessionId, cwd, [], '')
            sessionResumeMs = now() - resumeStart
            resumed = true
            needsFinalClose = true
            if (!commandsReceived) {
              await new Promise<void>((resolve) => {
                const done = (): void => {
                  if (waitTimer) clearTimeout(waitTimer)
                  waitTimer = undefined
                  waiters.delete(done)
                  resolve()
                }
                waitTimer = setTimeout(done, ACP_COMMANDS_WAIT_MS)
                waitTimer.unref?.()
                waiters.add(done)
              })
            }
            if (usageCommandAdvertised === true) {
              captured = ''
              capturing = true
              const usageStart = now()
              try {
                await client.prompt(init.sessionId, '/usage')
                acpUsageMs = now() - usageStart
                acpUsageMarkdown = captured
              } catch (e) {
                acpUsageError = `ACP /usage failed: ${sanitizeDiagnostic(errorMessage(e))}`
              } finally {
                capturing = false
              }
            }
          } catch (e) {
            resumeError = `session/resume failed: ${sanitizeDiagnostic(errorMessage(e))}`
          } finally {
            if (waitTimer) clearTimeout(waitTimer)
            waiters.clear()
            if (listening && typeof client.off === 'function') client.off('update', onUpdate)
            if (needsFinalClose && client.canCloseSession) {
              await client.closeSession(init.sessionId).catch(() => {})
            }
          }
        }

        if (canAdditionalDirectories && client.canCloseSession && !timedOut) {
          let extraSessionId: string | undefined
          const extraStart = now()
          try {
            const created = await mkdtemp(join(tmpdir(), 'agy-contract-extra-'))
            if (timedOut) {
              await rm(created, { recursive: true, force: true }).catch(() => {})
              throw new Error('ACP probe timed out')
            }
            extraDir = created
            const extraInit = await client.newSession(cwd, [], '', [extraDir])
            sessionAdditionalDirsMs = now() - extraStart
            extraSessionId = extraInit.sessionId || undefined
            additionalDirsSessionId = extraInit.sessionId
            additionalDirsConfigOptions = extraInit.configOptions
          } catch (e) {
            additionalDirsError = `session/new with additionalDirectories failed: ${sanitizeDiagnostic(errorMessage(e))}`
          } finally {
            if (extraSessionId && !timedOut) {
              try {
                await client.closeSession(extraSessionId)
                additionalDirsClosed = true
              } catch (e) {
                additionalDirsClosed = false
                additionalDirsCloseError = `session/close (additionalDirectories) failed: ${sanitizeDiagnostic(errorMessage(e))}`
              }
            }
          }
        }

        return {
          agentInfo: { name: info.name, version: info.version },
          sessionId: init.sessionId,
          configOptions: init.configOptions,
          tierName: init.tierName,
          canCloseSession: client.canCloseSession,
          closed,
          ...(closeError ? { closeError } : {}),
          canResumeSession,
          resumed,
          ...(resumeError ? { resumeError } : {}),
          canForkSession,
          ...(forkSessionId !== undefined ? { forkSessionId } : {}),
          ...(forkConfigOptions !== undefined ? { forkConfigOptions } : {}),
          ...(forkError ? { forkError } : {}),
          ...(forkClosed !== undefined ? { forkClosed } : {}),
          ...(forkCloseError ? { forkCloseError } : {}),
          canAdditionalDirectories,
          ...(additionalDirsSessionId !== undefined ? { additionalDirsSessionId } : {}),
          ...(additionalDirsConfigOptions !== undefined ? { additionalDirsConfigOptions } : {}),
          ...(additionalDirsError ? { additionalDirsError } : {}),
          ...(additionalDirsClosed !== undefined ? { additionalDirsClosed } : {}),
          ...(additionalDirsCloseError ? { additionalDirsCloseError } : {}),
          ...(usageCommandAdvertised !== undefined ? { usageCommandAdvertised } : {}),
          ...(acpUsageMarkdown !== undefined ? { acpUsageMarkdown } : {}),
          ...(acpUsageError ? { acpUsageError } : {}),
          initMs,
          sessionNewMs,
          ...(sessionCloseMs !== undefined ? { sessionCloseMs } : {}),
          ...(sessionForkMs !== undefined ? { sessionForkMs } : {}),
          ...(sessionAdditionalDirsMs !== undefined ? { sessionAdditionalDirsMs } : {}),
          ...(sessionResumeMs !== undefined ? { sessionResumeMs } : {}),
          ...(acpUsageMs !== undefined ? { acpUsageMs } : {})
        }
      }
      const runPromise = run()
      runPromise.catch(() => {})
      return await Promise.race([runPromise, timeout])
    } finally {
      if (timer) clearTimeout(timer)
      client.dispose()
      if (extraDir) await rm(extraDir, { recursive: true, force: true }).catch(() => {})
      await rm(cwd, { recursive: true, force: true }).catch(() => {})
    }
  }
}

async function runChangelogCheck(located: LocatedAgy, cwd: string): Promise<CliCommandResult> {
  let exitCode: number | null = null
  let spawnError: Error | undefined
  let killed = false
  const cli = new AgyCli({
    agyPath: located.path,
    cwd,
    spawn: (cmd, args, opts) => {
      const child = nodeSpawn(cmd, args, opts)
      const origKill = child.kill.bind(child)
      child.kill = ((...killArgs: Parameters<typeof child.kill>) => {
        killed = true
        return origKill(...killArgs)
      }) as typeof child.kill
      child.once('close', (code) => {
        exitCode = code
      })
      child.once('error', (err) => {
        spawnError = err
      })
      return child
    }
  })
  const raw = await cli.changelog()
  if (spawnError) {
    return { ok: false, reason: 'failed', detail: sanitizeDiagnostic(spawnError.message) }
  }
  if (killed) return { ok: false, reason: 'terminated' }
  if (exitCode !== 0) return { ok: false, reason: `exit-${exitCode ?? 'null'}` }
  return { ok: true, raw }
}

function createDefaultDeps(): ContractSelfCheckDeps {
  const now = (): number => performance.now()
  return {
    locate: () => locateAgy(),
    runAcpProbe: defaultRunAcpProbe(now),
    runCliCommand: async (located, cmd) => {
      const cwd = await mkdtemp(join(tmpdir(), 'agy-contract-cli-'))
      try {
        if (cmd === 'changelog') return await runChangelogCheck(located, cwd)
        const cli = new AgyCli({ agyPath: located.path, cwd })
        const res = await cli.run(cmd, { force: true })
        if (!res.ok) return { ok: false, reason: res.reason }
        return { ok: true, data: res.data }
      } finally {
        await rm(cwd, { recursive: true, force: true }).catch(() => {})
      }
    },
    now
  }
}

export async function runContractSelfCheck(
  partialDeps: Partial<ContractSelfCheckDeps> = {}
): Promise<ContractSelfCheckReport> {
  const defaults =
    partialDeps.locate && partialDeps.runAcpProbe && partialDeps.runCliCommand
      ? undefined
      : createDefaultDeps()
  const locate = partialDeps.locate ?? defaults!.locate
  const runAcpProbe = partialDeps.runAcpProbe ?? defaults!.runAcpProbe
  const runCliCommand = partialDeps.runCliCommand ?? defaults!.runCliCommand
  const now = partialDeps.now ?? (() => performance.now())

  const checks: ContractCheckResult[] = []
  let located: LocatedAgy | undefined
  let acpLatencyMs: AcpLatency | undefined

  const d0 = now()
  try {
    const found = await locate()
    if (!isVersionAtLeast(found.version, MIN_AGY_VERSION)) {
      checks.push({
        id: 'discovery',
        label: 'agy Core discovery & version gate',
        status: 'fail',
        durationMs: now() - d0,
        diagnostic: `agy at ${found.path} is version ${found.version}; requires >= ${MIN_AGY_VERSION}`
      })
    } else {
      located = found
      checks.push({
        id: 'discovery',
        label: 'agy Core discovery & version gate',
        status: 'pass',
        durationMs: now() - d0,
        detail: `${found.version} (${found.path})`
      })
    }
  } catch (e) {
    checks.push({
      id: 'discovery',
      label: 'agy Core discovery & version gate',
      status: 'fail',
      durationMs: now() - d0,
      diagnostic: errorMessage(e)
    })
  }

  if (!located) {
    const skip = (id: ContractCheckId, label: string): ContractCheckResult => ({
      id,
      label,
      status: 'skip',
      durationMs: 0,
      diagnostic: 'Skipped because agy Core discovery failed'
    })
    checks.push(
      skip('acp', 'ACP initialize, session/new configOptions & session/close'),
      skip('acp-usage', 'ACP session/resume & zero-quota /usage'),
      skip('acp-fork', 'ACP session/fork native branch'),
      skip('acp-additional-dirs', 'ACP session/new additionalDirectories'),
      skip('usage', '/usage JSON schema'),
      skip('mcp', 'mcp list table format'),
      skip('plugins', 'plugin list --json schema'),
      skip('changelog', 'agy changelog retrieval')
    )
    return { ok: false, exitCode: 1, minVersion: MIN_AGY_VERSION, checks }
  }

  // 2. ACP probe + 2b. session/resume & zero-quota ACP /usage
  const a0 = now()
  let probeResult: AcpProbeResult | undefined
  try {
    const probe = await runAcpProbe(located)
    probeResult = probe
    const totalMs = now() - a0
    acpLatencyMs = {
      totalMs,
      ...(probe.initMs !== undefined ? { initMs: probe.initMs } : {}),
      ...(probe.sessionNewMs !== undefined ? { sessionNewMs: probe.sessionNewMs } : {}),
      ...(probe.sessionCloseMs !== undefined ? { sessionCloseMs: probe.sessionCloseMs } : {}),
      ...(probe.sessionForkMs !== undefined ? { sessionForkMs: probe.sessionForkMs } : {}),
      ...(probe.sessionAdditionalDirsMs !== undefined
        ? { sessionAdditionalDirsMs: probe.sessionAdditionalDirsMs }
        : {}),
      ...(probe.sessionResumeMs !== undefined ? { sessionResumeMs: probe.sessionResumeMs } : {}),
      ...(probe.acpUsageMs !== undefined ? { acpUsageMs: probe.acpUsageMs } : {})
    }
    const shapeError = validateConfigOptions(probe.configOptions)
    const issues: string[] = []
    if (shapeError) issues.push(shapeError)
    if (!probe.canCloseSession || !probe.closed) {
      issues.push(probe.closeError ?? 'session/close did not complete')
    }
    if (issues.length > 0) {
      checks.push({
        id: 'acp',
        label: 'ACP initialize, session/new configOptions & session/close',
        status: 'fail',
        durationMs: totalMs,
        diagnostic: issues.join('; ')
      })
    } else {
      const count = (probe.configOptions as unknown[]).length
      const tier = probe.tierName ? `, tier=${probe.tierName}` : ''
      checks.push({
        id: 'acp',
        label: 'ACP initialize, session/new configOptions & session/close',
        status: 'pass',
        durationMs: totalMs,
        detail: `${count} configOption(s)${tier}`
      })
    }
  } catch (e) {
    const totalMs = now() - a0
    acpLatencyMs = { totalMs }
    checks.push({
      id: 'acp',
      label: 'ACP initialize, session/new configOptions & session/close',
      status: 'fail',
      durationMs: totalMs,
      diagnostic: errorMessage(e)
    })
  }

  // 2b. ACP session/resume + zero-quota /usage (skip safely when usage command is absent)
  const auDuration = (probeResult?.sessionResumeMs ?? 0) + (probeResult?.acpUsageMs ?? 0)
  if (!probeResult) {
    checks.push({
      id: 'acp-usage',
      label: 'ACP session/resume & zero-quota /usage',
      status: 'skip',
      durationMs: 0,
      diagnostic: 'Skipped because ACP probe failed'
    })
  } else if (!probeResult.canResumeSession) {
    checks.push({
      id: 'acp-usage',
      label: 'ACP session/resume & zero-quota /usage',
      status: 'skip',
      durationMs: auDuration,
      diagnostic: 'session/resume capability not advertised by agy Core'
    })
  } else if (!probeResult.closed) {
    checks.push({
      id: 'acp-usage',
      label: 'ACP session/resume & zero-quota /usage',
      status: 'skip',
      durationMs: auDuration,
      diagnostic: probeResult.closeError
        ? `Skipped because session/close failed (${probeResult.closeError})`
        : 'Skipped because session/close did not complete'
    })
  } else if (probeResult.resumed === false) {
    checks.push({
      id: 'acp-usage',
      label: 'ACP session/resume & zero-quota /usage',
      status: 'fail',
      durationMs: auDuration,
      diagnostic: probeResult.resumeError
        ? sanitizeDiagnostic(probeResult.resumeError)
        : 'session/resume did not succeed'
    })
  } else if (probeResult.usageCommandAdvertised !== true) {
    checks.push({
      id: 'acp-usage',
      label: 'ACP session/resume & zero-quota /usage',
      status: 'skip',
      durationMs: auDuration,
      diagnostic:
        'available_commands_update did not advertise "usage" (skipped to avoid spending quota)'
    })
  } else if (probeResult.acpUsageError) {
    checks.push({
      id: 'acp-usage',
      label: 'ACP session/resume & zero-quota /usage',
      status: 'fail',
      durationMs: auDuration,
      diagnostic: sanitizeDiagnostic(probeResult.acpUsageError)
    })
  } else {
    const parsed = parseAcpUsageMarkdown(probeResult.acpUsageMarkdown ?? '', Date.now())
    if (!parsed) {
      checks.push({
        id: 'acp-usage',
        label: 'ACP session/resume & zero-quota /usage',
        status: 'fail',
        durationMs: auDuration,
        diagnostic: 'ACP /usage Markdown did not match parseAcpUsageMarkdown schema'
      })
    } else {
      const buckets = parsed.reduce((sum, g) => sum + g.buckets.length, 0)
      checks.push({
        id: 'acp-usage',
        label: 'ACP session/resume & zero-quota /usage',
        status: 'pass',
        durationMs: auDuration,
        detail: `${parsed.length} group(s), ${buckets} bucket(s)`
      })
    }
  }

  // 2c. ACP native session/fork check (skip safely when capability is absent)
  const forkDuration = probeResult?.sessionForkMs ?? 0
  if (!probeResult) {
    checks.push({
      id: 'acp-fork',
      label: 'ACP session/fork native branch',
      status: 'skip',
      durationMs: 0,
      diagnostic: 'Skipped because ACP probe failed'
    })
  } else if (!probeResult.canForkSession) {
    checks.push({
      id: 'acp-fork',
      label: 'ACP session/fork native branch',
      status: 'skip',
      durationMs: forkDuration,
      diagnostic: 'session/fork capability not advertised by agy Core'
    })
  } else if (!probeResult.canCloseSession) {
    checks.push({
      id: 'acp-fork',
      label: 'ACP session/fork native branch',
      status: 'skip',
      durationMs: forkDuration,
      diagnostic: 'Skipped because session/close capability is not advertised'
    })
  } else if (probeResult.sessionId !== undefined && !isNonEmptyString(probeResult.sessionId)) {
    checks.push({
      id: 'acp-fork',
      label: 'ACP session/fork native branch',
      status: 'skip',
      durationMs: forkDuration,
      diagnostic: 'Skipped because source sessionId was missing'
    })
  } else if (probeResult.forkError) {
    checks.push({
      id: 'acp-fork',
      label: 'ACP session/fork native branch',
      status: 'fail',
      durationMs: forkDuration,
      diagnostic: probeResult.forkError
    })
  } else {
    const forkIssues: string[] = []
    if (!isNonEmptyString(probeResult.forkSessionId)) {
      forkIssues.push('session/fork did not return a sessionId')
    } else if (
      isNonEmptyString(probeResult.sessionId) &&
      probeResult.forkSessionId === probeResult.sessionId
    ) {
      forkIssues.push('session/fork returned the same sessionId as the source session')
    } else if (probeResult.forkClosed !== true) {
      forkIssues.push(probeResult.forkCloseError ?? 'session/close (forked) did not complete')
    }
    const forkShapeError = validateConfigOptions(probeResult.forkConfigOptions)
    if (forkShapeError) forkIssues.push(forkShapeError)
    if (forkIssues.length > 0) {
      checks.push({
        id: 'acp-fork',
        label: 'ACP session/fork native branch',
        status: 'fail',
        durationMs: forkDuration,
        diagnostic: forkIssues.join('; ')
      })
    } else {
      const count = (probeResult.forkConfigOptions as unknown[]).length
      checks.push({
        id: 'acp-fork',
        label: 'ACP session/fork native branch',
        status: 'pass',
        durationMs: forkDuration,
        detail: `${count} configOption(s), distinct session closed`
      })
    }
  }

  // 2d. ACP Workspace Scope (additionalDirectories) check (skip safely when capability is absent)
  const additionalDirsDuration = probeResult?.sessionAdditionalDirsMs ?? 0
  if (!probeResult) {
    checks.push({
      id: 'acp-additional-dirs',
      label: 'ACP session/new additionalDirectories',
      status: 'skip',
      durationMs: 0,
      diagnostic: 'Skipped because ACP probe failed'
    })
  } else if (!probeResult.canAdditionalDirectories) {
    checks.push({
      id: 'acp-additional-dirs',
      label: 'ACP session/new additionalDirectories',
      status: 'skip',
      durationMs: additionalDirsDuration,
      diagnostic: 'additionalDirectories capability not advertised by agy Core'
    })
  } else if (!probeResult.canCloseSession) {
    checks.push({
      id: 'acp-additional-dirs',
      label: 'ACP session/new additionalDirectories',
      status: 'skip',
      durationMs: additionalDirsDuration,
      diagnostic: 'Skipped because session/close capability is not advertised'
    })
  } else if (probeResult.additionalDirsError) {
    checks.push({
      id: 'acp-additional-dirs',
      label: 'ACP session/new additionalDirectories',
      status: 'fail',
      durationMs: additionalDirsDuration,
      diagnostic: probeResult.additionalDirsError
    })
  } else {
    const dirIssues: string[] = []
    if (!isNonEmptyString(probeResult.additionalDirsSessionId)) {
      dirIssues.push('session/new with additionalDirectories did not return a sessionId')
    } else if (probeResult.additionalDirsClosed !== true) {
      dirIssues.push(
        probeResult.additionalDirsCloseError ??
          'session/close (additionalDirectories) did not complete'
      )
    }
    const dirShapeError = validateConfigOptions(probeResult.additionalDirsConfigOptions)
    if (dirShapeError) dirIssues.push(dirShapeError)
    if (dirIssues.length > 0) {
      checks.push({
        id: 'acp-additional-dirs',
        label: 'ACP session/new additionalDirectories',
        status: 'fail',
        durationMs: additionalDirsDuration,
        diagnostic: dirIssues.join('; ')
      })
    } else {
      const count = (probeResult.additionalDirsConfigOptions as unknown[]).length
      checks.push({
        id: 'acp-additional-dirs',
        label: 'ACP session/new additionalDirectories',
        status: 'pass',
        durationMs: additionalDirsDuration,
        detail: `${count} configOption(s), session closed`
      })
    }
  }

  // 3. /usage JSON parsing
  const u0 = now()
  try {
    const res = await runCliCommand(located, 'usage')
    if (!res.ok) {
      checks.push({
        id: 'usage',
        label: '/usage JSON schema',
        status: 'fail',
        durationMs: now() - u0,
        diagnostic:
          res.reason === 'logged-out'
            ? 'agy -p "/usage" --output-format json failed (logged-out): run "agy" to sign in'
            : `agy -p "/usage" --output-format json failed (${sanitizeDiagnostic(res.reason)})${res.detail ? `: ${sanitizeDiagnostic(res.detail)}` : ''}`
      })
    } else {
      const parsed = parseUsage(res.data)
      if (!parsed) {
        checks.push({
          id: 'usage',
          label: '/usage JSON schema',
          status: 'fail',
          durationMs: now() - u0,
          diagnostic:
            '/usage payload did not match parseUsage schema (expected { groups: [{ name, buckets: [{ remaining_fraction }] }] })'
        })
      } else {
        const buckets = parsed.groups.reduce((sum, g) => sum + g.buckets.length, 0)
        checks.push({
          id: 'usage',
          label: '/usage JSON schema',
          status: 'pass',
          durationMs: now() - u0,
          detail: `${parsed.groups.length} group(s), ${buckets} bucket(s)`
        })
      }
    }
  } catch (e) {
    checks.push({
      id: 'usage',
      label: '/usage JSON schema',
      status: 'fail',
      durationMs: now() - u0,
      diagnostic: errorMessage(e)
    })
  }

  // 4. mcp list table parsing
  const m0 = now()
  try {
    const res = await runCliCommand(located, 'mcp')
    if (!res.ok) {
      checks.push({
        id: 'mcp',
        label: 'mcp list table format',
        status: 'fail',
        durationMs: now() - m0,
        diagnostic:
          res.reason === 'unparsed'
            ? 'mcp list output did not match expected table header "NAME  TYPE  STATUS  COMMAND/URL" or "No MCP servers configured."'
            : `agy mcp list failed (${res.reason})`
      })
    } else {
      const parsed =
        typeof res.raw === 'string'
          ? parseMcpList(res.raw)
          : Array.isArray(res.data)
            ? res.data
            : null
      if (!parsed) {
        checks.push({
          id: 'mcp',
          label: 'mcp list table format',
          status: 'fail',
          durationMs: now() - m0,
          diagnostic:
            'mcp list output did not match expected table header "NAME  TYPE  STATUS  COMMAND/URL" or "No MCP servers configured."'
        })
      } else {
        checks.push({
          id: 'mcp',
          label: 'mcp list table format',
          status: 'pass',
          durationMs: now() - m0,
          detail: `${parsed.length} server(s)`
        })
      }
    }
  } catch (e) {
    checks.push({
      id: 'mcp',
      label: 'mcp list table format',
      status: 'fail',
      durationMs: now() - m0,
      diagnostic: errorMessage(e)
    })
  }

  // 5. plugin list --json parsing
  const p0 = now()
  try {
    const res = await runCliCommand(located, 'plugins')
    if (!res.ok) {
      checks.push({
        id: 'plugins',
        label: 'plugin list --json schema',
        status: 'fail',
        durationMs: now() - p0,
        diagnostic:
          res.reason === 'unparsed'
            ? 'plugin list --json output did not match expected JSON array of { name: string, enabled: boolean }'
            : `agy plugin list --json failed (${res.reason})`
      })
    } else {
      const parsed =
        typeof res.raw === 'string'
          ? parsePluginList(res.raw)
          : Array.isArray(res.data)
            ? res.data
            : null
      if (!parsed) {
        checks.push({
          id: 'plugins',
          label: 'plugin list --json schema',
          status: 'fail',
          durationMs: now() - p0,
          diagnostic:
            'plugin list --json output did not match expected JSON array of { name: string, enabled: boolean }'
        })
      } else {
        checks.push({
          id: 'plugins',
          label: 'plugin list --json schema',
          status: 'pass',
          durationMs: now() - p0,
          detail: `${parsed.length} plugin(s)`
        })
      }
    }
  } catch (e) {
    checks.push({
      id: 'plugins',
      label: 'plugin list --json schema',
      status: 'fail',
      durationMs: now() - p0,
      diagnostic: errorMessage(e)
    })
  }

  // 6. agy changelog retrieval (must succeed even when notes contain "Authentication required")
  const c0 = now()
  try {
    const res = await runCliCommand(located, 'changelog')
    if (!res.ok) {
      checks.push({
        id: 'changelog',
        label: 'agy changelog retrieval',
        status: 'fail',
        durationMs: now() - c0,
        diagnostic: `agy changelog failed (${sanitizeDiagnostic(res.reason)})${res.detail ? `: ${sanitizeDiagnostic(res.detail)}` : ''}`
      })
    } else if (typeof res.raw !== 'string' || res.raw.trim().length === 0) {
      checks.push({
        id: 'changelog',
        label: 'agy changelog retrieval',
        status: 'fail',
        durationMs: now() - c0,
        diagnostic: 'agy changelog returned empty output'
      })
    } else {
      const lineCount = res.raw.trim().split(/\r?\n/).length
      const sawAuthPhrase = res.raw.includes('Authentication required')
      checks.push({
        id: 'changelog',
        label: 'agy changelog retrieval',
        status: 'pass',
        durationMs: now() - c0,
        detail: sawAuthPhrase
          ? `${lineCount} line(s), contains "Authentication required" (clean)`
          : `${lineCount} line(s)`
      })
    }
  } catch (e) {
    checks.push({
      id: 'changelog',
      label: 'agy changelog retrieval',
      status: 'fail',
      durationMs: now() - c0,
      diagnostic: sanitizeDiagnostic(errorMessage(e))
    })
  }

  const ok = checks.every(
    (c) =>
      c.status === 'pass' ||
      ((c.id === 'acp-usage' || c.id === 'acp-fork' || c.id === 'acp-additional-dirs') &&
        c.status === 'skip')
  )
  return {
    ok,
    exitCode: ok ? 0 : 1,
    minVersion: MIN_AGY_VERSION,
    located,
    ...(acpLatencyMs ? { acpLatencyMs } : {}),
    checks
  }
}

export function formatContractReport(report: ContractSelfCheckReport): string {
  const lines: string[] = [`agy Core contract self-check (min >= ${report.minVersion})`]
  for (const c of report.checks) {
    const tag = c.status === 'pass' ? '[PASS]' : c.status === 'fail' ? '[FAIL]' : '[SKIP]'
    const suffix = c.detail ? ` — ${c.detail}` : ''
    lines.push(`${tag} ${c.id} (${Math.round(c.durationMs)}ms)${suffix}`)
    if (c.diagnostic) lines.push(`       diagnostic: ${c.diagnostic}`)
  }
  if (report.acpLatencyMs) {
    lines.push(`ACP probe latency: ${formatLatencyBreakdown(report.acpLatencyMs)}`)
  }
  const passed = report.checks.filter((c) => c.status === 'pass').length
  const failed = report.checks.filter((c) => c.status === 'fail').length
  const skipped = report.checks.filter((c) => c.status === 'skip').length
  const total = report.checks.length
  if (report.ok) {
    const extra = skipped > 0 ? ` (${skipped} skipped)` : ''
    lines.push(`Result: ${passed}/${total} passed${extra}`)
  } else {
    const extra = skipped > 0 ? `, ${skipped} skipped` : ''
    lines.push(`Result: ${passed}/${total} passed, ${failed} failed${extra} (exit code 1)`)
  }
  return lines.join('\n')
}
