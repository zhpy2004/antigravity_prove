import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseUsage } from '../../shared/agy-cli-data'
import { AcpClient } from './acp-client'
import { AgyCli, parseMcpList, parsePluginList } from './agy-cli'
import { isVersionAtLeast, locateAgy, MIN_AGY_VERSION, type LocatedAgy } from './locate'

export type ContractCheckId = 'discovery' | 'acp' | 'usage' | 'mcp' | 'plugins'
export type ContractCheckStatus = 'pass' | 'fail' | 'skip'
export type ContractCliCommand = 'usage' | 'mcp' | 'plugins'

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
  configOptions: unknown
  tierName?: string
  canCloseSession: boolean
  closed: boolean
  closeError?: string
  initMs?: number
  sessionNewMs?: number
  sessionCloseMs?: number
}

export type CliCommandResult =
  { ok: true; data?: unknown; raw?: string } | { ok: false; reason: string; detail?: string }

export interface AcpLatency {
  totalMs: number
  initMs?: number
  sessionNewMs?: number
  sessionCloseMs?: number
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

function formatLatencyBreakdown(latency: AcpLatency): string {
  const parts: string[] = []
  if (latency.initMs !== undefined) parts.push(`init ${Math.round(latency.initMs)}ms`)
  if (latency.sessionNewMs !== undefined) {
    parts.push(`session/new ${Math.round(latency.sessionNewMs)}ms`)
  }
  if (latency.sessionCloseMs !== undefined) {
    parts.push(`session/close ${Math.round(latency.sessionCloseMs)}ms`)
  }
  return parts.length > 0
    ? `${Math.round(latency.totalMs)}ms (${parts.join(', ')})`
    : `${Math.round(latency.totalMs)}ms`
}

function defaultRunAcpProbe(now: () => number): (located: LocatedAgy) => Promise<AcpProbeResult> {
  return async (located) => {
    const cwd = await mkdtemp(join(tmpdir(), 'agy-contract-check-'))
    const client = AcpClient.spawn(located.path, ['acp', '--process-per-session'], { cwd })
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`ACP probe timed out after ${ACP_PROBE_TIMEOUT_MS}ms`)),
          ACP_PROBE_TIMEOUT_MS
        )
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
        if (!init.sessionId) {
          closeError = 'session/new did not return a sessionId'
        } else if (!client.canCloseSession) {
          closeError = 'agentCapabilities.sessionCapabilities.close is not advertised'
        } else {
          const closeStart = now()
          try {
            await client.closeSession(init.sessionId)
            sessionCloseMs = now() - closeStart
            closed = true
          } catch (e) {
            closeError = `session/close failed: ${errorMessage(e)}`
          }
        }
        return {
          agentInfo: { name: info.name, version: info.version },
          configOptions: init.configOptions,
          tierName: init.tierName,
          canCloseSession: client.canCloseSession,
          closed,
          ...(closeError ? { closeError } : {}),
          initMs,
          sessionNewMs,
          ...(sessionCloseMs !== undefined ? { sessionCloseMs } : {})
        }
      }
      const runPromise = run()
      runPromise.catch(() => {})
      return await Promise.race([runPromise, timeout])
    } finally {
      if (timer) clearTimeout(timer)
      client.dispose()
      await rm(cwd, { recursive: true, force: true }).catch(() => {})
    }
  }
}

function createDefaultDeps(): ContractSelfCheckDeps {
  const now = (): number => performance.now()
  return {
    locate: () => locateAgy(),
    runAcpProbe: defaultRunAcpProbe(now),
    runCliCommand: async (located, cmd) => {
      const cwd = await mkdtemp(join(tmpdir(), 'agy-contract-cli-'))
      try {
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
      skip('usage', '/usage JSON schema'),
      skip('mcp', 'mcp list table format'),
      skip('plugins', 'plugin list --json schema')
    )
    return { ok: false, exitCode: 1, minVersion: MIN_AGY_VERSION, checks }
  }

  // 2. ACP probe
  const a0 = now()
  try {
    const probe = await runAcpProbe(located)
    const totalMs = now() - a0
    acpLatencyMs = {
      totalMs,
      ...(probe.initMs !== undefined ? { initMs: probe.initMs } : {}),
      ...(probe.sessionNewMs !== undefined ? { sessionNewMs: probe.sessionNewMs } : {}),
      ...(probe.sessionCloseMs !== undefined ? { sessionCloseMs: probe.sessionCloseMs } : {})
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
            : `agy -p "/usage" --output-format json failed (${res.reason})${res.detail ? `: ${res.detail}` : ''}`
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

  const ok = checks.every((c) => c.status === 'pass')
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
    lines.push(`Result: ${passed}/${total} passed`)
  } else {
    const extra = skipped > 0 ? `, ${skipped} skipped` : ''
    lines.push(`Result: ${passed}/${total} passed, ${failed} failed${extra} (exit code 1)`)
  }
  return lines.join('\n')
}
