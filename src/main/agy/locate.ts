import { execFile } from 'node:child_process'

export const MIN_AGY_VERSION = '1.5.9'

/** The only agy we drive. Never resolved through PATH (PATH has 1.4.2, which lacks `acp`). */
export function defaultAgyPath(env: NodeJS.ProcessEnv = process.env): string {
  const home = env.USERPROFILE ?? ''
  return `${home.replace(/[\\/]+$/, '')}\\.gemini\\bin\\agy.exe`
}

export function parseAgyVersion(stdout: string): string | null {
  const first = stdout.split(/\r?\n/)[0] ?? ''
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(first)
  return m ? m[0] : null
}

export function isVersionAtLeast(v: string, min: string): boolean {
  const a = v.split('.').map(Number)
  const b = min.split('.').map(Number)
  for (let i = 0; i < 3; i++) {
    const x = a[i] ?? 0
    const y = b[i] ?? 0
    if (x !== y) return x > y
  }
  return true
}

const defaultExec = (file: string, args: string[]): Promise<string> =>
  new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true, timeout: 15000, encoding: 'utf8' }, (err, stdout) => {
      if (err) reject(err)
      else resolve(stdout)
    })
  })

export async function locateAgy(
  opts: { path?: string; exec?: (file: string, args: string[]) => Promise<string> } = {}
): Promise<{
  path: string
  version: string
}> {
  const path = opts.path ?? defaultAgyPath()
  const exec = opts.exec ?? defaultExec
  let out: string
  try {
    out = await exec(path, ['--version'])
  } catch (e) {
    throw new Error(
      `Cannot run agy at ${path} (need version >= ${MIN_AGY_VERSION}): ${e instanceof Error ? e.message : String(e)}`,
      { cause: e }
    )
  }
  const version = parseAgyVersion(out)
  if (!version)
    throw new Error(
      `Cannot read agy version from ${path} (need >= ${MIN_AGY_VERSION}); got: ${out.trim().slice(0, 200)}`
    )
  if (!isVersionAtLeast(version, MIN_AGY_VERSION))
    throw new Error(
      `agy at ${path} is version ${version}; Antigravity Desktop needs >= ${MIN_AGY_VERSION}`
    )
  return { path, version }
}
