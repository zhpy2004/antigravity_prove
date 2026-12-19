import { execFile } from 'node:child_process'
import { stat as fsStat } from 'node:fs/promises'
import { win32 } from 'node:path'

export const MIN_AGY_VERSION = '1.5.9'

/** Primary official agy install path; see `candidateAgyPaths` for full discovery order. */
export function defaultAgyPath(env: NodeJS.ProcessEnv = process.env): string {
  const home = env.USERPROFILE ?? ''
  return `${home.replace(/[\\/]+$/, '')}\\.gemini\\bin\\agy.exe`
}

export function normalizeAgyPathKey(p: string): string {
  return win32
    .normalize(p)
    .replace(/[\\/]+$/, '')
    .toLowerCase()
}

function joinAgy(dir: string): string {
  return `${dir.replace(/[\\/]+$/, '')}\\agy.exe`
}

/** Deduplicated candidate binaries in priority order (`.gemini\bin`, `%LOCALAPPDATA%\agy\bin`, `PATH`). */
export function candidateAgyPaths(env: NodeJS.ProcessEnv = process.env): string[] {
  const raw: string[] = []
  const userProfile = env.USERPROFILE?.trim()
  if (userProfile) raw.push(defaultAgyPath(env))
  const localAppData = env.LOCALAPPDATA?.trim()
  if (localAppData) raw.push(`${localAppData.replace(/[\\/]+$/, '')}\\agy\\bin\\agy.exe`)
  const pathEnv = env.PATH ?? env.Path ?? ''
  for (const entry of pathEnv.split(';')) {
    const dir = entry.trim().replace(/^"|"$/g, '').trim()
    if (dir) raw.push(joinAgy(dir))
  }
  const seen = new Set<string>()
  const out: string[] = []
  for (const p of raw) {
    const key = normalizeAgyPathKey(p)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(p)
  }
  return out
}

export function parseAgyVersion(stdout: string): string | null {
  const first = stdout.split(/\r?\n/)[0] ?? ''
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(first)
  return m ? m[0] : null
}

export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) {
    const x = pa[i] ?? 0
    const y = pb[i] ?? 0
    if (x !== y) return x - y
  }
  return 0
}

export function isVersionAtLeast(v: string, min: string): boolean {
  return compareVersions(v, min) >= 0
}

const defaultExec = (file: string, args: string[]): Promise<string> =>
  new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true, timeout: 15000, encoding: 'utf8' }, (err, stdout) => {
      if (err) reject(err)
      else resolve(stdout)
    })
  })

export interface LocateAgyOptions {
  path?: string
  env?: NodeJS.ProcessEnv
  exists?: (file: string) => boolean | Promise<boolean>
  stat?: (file: string) => unknown | Promise<unknown>
  exec?: (file: string, args: string[]) => Promise<string>
}

export interface LocatedAgy {
  path: string
  version: string
}

function isNonFileStat(st: unknown): boolean {
  return (
    typeof st === 'object' &&
    st !== null &&
    'isFile' in st &&
    typeof (st as { isFile?: unknown }).isFile === 'function' &&
    !(st as { isFile: () => boolean }).isFile()
  )
}

async function probeCandidate(
  path: string,
  deps: {
    exists?: (file: string) => boolean | Promise<boolean>
    stat?: (file: string) => unknown | Promise<unknown>
    exec: (file: string, args: string[]) => Promise<string>
  },
  prefix = ''
): Promise<LocatedAgy> {
  if (deps.exists) {
    let ok: boolean
    try {
      ok = await deps.exists(path)
    } catch (e) {
      throw new Error(
        `${prefix}Cannot access agy at ${path} (need version >= ${MIN_AGY_VERSION}): ${e instanceof Error ? e.message : String(e)}`,
        { cause: e }
      )
    }
    if (!ok)
      throw new Error(`${prefix}Cannot find agy at ${path} (need version >= ${MIN_AGY_VERSION})`)
  }
  if (deps.stat) {
    let st: unknown
    try {
      st = await deps.stat(path)
    } catch (e) {
      throw new Error(
        `${prefix}Cannot access agy at ${path} (need version >= ${MIN_AGY_VERSION}): ${e instanceof Error ? e.message : String(e)}`,
        { cause: e }
      )
    }
    if (isNonFileStat(st))
      throw new Error(
        `${prefix}Cannot use agy at ${path}: not a file (need version >= ${MIN_AGY_VERSION})`
      )
  }

  let out: string
  try {
    out = await deps.exec(path, ['--version'])
  } catch (e) {
    throw new Error(
      `${prefix}Cannot run agy at ${path} (need version >= ${MIN_AGY_VERSION}): ${e instanceof Error ? e.message : String(e)}`,
      { cause: e }
    )
  }
  const version = parseAgyVersion(out)
  if (!version)
    throw new Error(
      `${prefix}Cannot read agy version from ${path} (need >= ${MIN_AGY_VERSION}); got: ${out.trim().slice(0, 200)}`
    )
  if (!isVersionAtLeast(version, MIN_AGY_VERSION))
    throw new Error(
      `${prefix}agy at ${path} is version ${version}; Antigravity Desktop needs >= ${MIN_AGY_VERSION}`
    )
  return { path, version }
}

export async function locateAgy(opts: LocateAgyOptions = {}): Promise<LocatedAgy> {
  const env = opts.env ?? process.env
  const deps = {
    exists: opts.exists,
    stat: opts.stat ?? (!opts.exists && !opts.exec ? fsStat : undefined),
    exec: opts.exec ?? defaultExec
  }
  if (opts.path) return probeCandidate(opts.path, deps)
  const override = env.AGY_PATH?.trim() || undefined
  if (override) return probeCandidate(override, deps, 'AGY_PATH: ')

  const candidates = candidateAgyPaths(env)
  const failures: string[] = []
  let best: LocatedAgy | null = null
  for (const candidate of candidates) {
    try {
      const found = await probeCandidate(candidate, deps)
      // Strict `>` preserves the earliest priority slot when semantic versions tie.
      if (!best || compareVersions(found.version, best.version) > 0) best = found
    } catch (e) {
      failures.push(e instanceof Error ? e.message : String(e))
    }
  }
  if (best) return best
  const detail = failures.length > 0 ? failures.join('; ') : 'no candidate locations available'
  throw new Error(`No compatible agy found (need version >= ${MIN_AGY_VERSION}): ${detail}`)
}
