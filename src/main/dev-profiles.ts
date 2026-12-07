import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs'
import { join, resolve, relative, isAbsolute, dirname } from 'node:path'
import type { DevProfile, ShellName } from '../shared/dev-workspace'

export function validPort(port: unknown): port is number {
  return typeof port === 'number' && Number.isInteger(port) && port > 0 && port <= 65535
}
export function isLocal(url: URL): boolean {
  return ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
}
export function targetUrl(raw: string): URL {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 4096 || /[\p{Cc}\p{Cf}\\]/u.test(raw))
    throw Error('DEV_URL')
  let url: URL
  try {
    url = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : 'http://' + raw)
  } catch {
    throw Error('DEV_URL')
  }
  if (
    !['https:', 'http:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    (!isLocal(url) && url.protocol !== 'https:')
  )
    throw Error('DEV_URL')
  return url
}
export function localAddress(output: string): string | undefined {
  const urls = Array.from(
    output.matchAll(/https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):(\d{1,5})(?!\d)/gi)
  )
  const last = urls.at(-1)
  return last && validPort(Number(last[1]))
    ? last[0].replace('0.0.0.0', '127.0.0.1') + '/'
    : undefined
}
export function shellPaths(env = process.env): Partial<Record<ShellName, string>> {
  const root = env.SystemRoot || 'C:\\Windows'
  const git = [
    env.ProgramFiles,
    env['ProgramFiles(x86)'],
    join(env.LOCALAPPDATA || 'C:\\', 'Programs')
  ]
    .filter((p): p is string => !!p)
    .map((p) => join(p, 'Git', 'bin', 'bash.exe'))
    .concat(
      (env.PATH ?? '')
        .split(';')
        .filter((p) => isAbsolute(p) && /[\\/]Git[\\/](?:cmd|bin)$/i.test(p))
        .map((p) => join(dirname(p), 'bin', 'bash.exe'))
    )
    .find((p) => existsSync(p))
  return {
    PowerShell: join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    CMD: join(root, 'System32', 'cmd.exe'),
    ...(git && { 'Git Bash': git })
  }
}
const safeString = (s: unknown): s is string =>
  typeof s === 'string' && s.length <= 2048 && !/[\p{Cc}\p{Cf}]/u.test(s)
export function workspaceFolder(root: string, rel: string): string {
  const base = realpathSync(root)
  const actual = realpathSync(resolve(base, rel))
  const delta = relative(base, actual)
  if (
    delta === '..' ||
    delta.startsWith('../') ||
    delta.startsWith('..\\') ||
    isAbsolute(delta) ||
    !lstatSync(actual).isDirectory()
  )
    throw Error('DEV_CONFIG')
  return actual
}
export function profiles(root: string): DevProfile[] {
  const file = ['.agy', '.claude']
    .map((n) => join(root, n, 'launch.json'))
    .find((p) => existsSync(p))
  if (!file) {
    const manifest = join(root, 'package.json')
    if (!existsSync(manifest)) return []
    try {
      const stat = lstatSync(manifest)
      if (!stat.isFile() || stat.size > 262144) return []
      const pkg = JSON.parse(readFileSync(manifest, 'utf8'))
      return ['dev', 'start', 'preview']
        .filter((name) => typeof pkg.scripts?.[name] === 'string')
        .map((name) => ({
          name: 'npm run ' + name,
          executable: 'npm',
          args: ['run', name],
          cwd: root,
          autoVerify: true
        }))
    } catch {
      return []
    }
  }
  const st = lstatSync(file)
  if (
    !st.isFile() ||
    st.size > 131072 ||
    st.isSymbolicLink() ||
    lstatSync(dirname(file)).isSymbolicLink()
  )
    throw Error('DEV_CONFIG')
  const config = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  const rows = config.configurations
  if (config.autoVerify !== undefined && typeof config.autoVerify !== 'boolean')
    throw Error('DEV_CONFIG')
  if (!Array.isArray(rows) || rows.length > 32) throw Error('DEV_CONFIG')
  const used = new Set<string>()
  return rows.map((row) => {
    const { name, port, env, autoPort, autoVerify = config.autoVerify ?? true } = row
    if (
      row.program !== undefined &&
      (!safeString(row.program) ||
        !row.program.trim() ||
        row.program.startsWith('-') ||
        !Array.isArray(row.args ?? []))
    )
      throw Error('DEV_CONFIG')
    const executable = row.program ? 'node' : row.runtimeExecutable
    const args = row.program ? [row.program, ...(row.args ?? [])] : (row.runtimeArgs ?? [])
    if (autoPort !== undefined && typeof autoPort !== 'boolean') throw Error('DEV_CONFIG')
    if (
      env !== undefined &&
      (!env ||
        typeof env !== 'object' ||
        Array.isArray(env) ||
        Object.keys(env).length > 64 ||
        Object.entries(env).some(
          ([k, v]) =>
            !/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) ||
            /^(PATH|NODE_OPTIONS|NODE_PATH|ELECTRON_.*|AGY_.*|AGYHOST_.*|COMSPEC|SYSTEMROOT|PATHEXT|__PROTO__)$/i.test(
              k
            ) ||
            !safeString(v)
        ))
    )
      throw Error('DEV_CONFIG')
    const url = row.url === undefined ? undefined : targetUrl(row.url)
    if (url && !isLocal(url)) throw Error('DEV_CONFIG')
    const cwd = row.cwd ?? '.'
    if (
      !safeString(name) ||
      !name.trim() ||
      used.has(name) ||
      !safeString(executable) ||
      !executable.trim() ||
      !Array.isArray(args) ||
      args.length > 64 ||
      !args.every(safeString) ||
      !safeString(cwd) ||
      (port !== undefined && !validPort(port)) ||
      (autoVerify !== undefined && typeof autoVerify !== 'boolean')
    )
      throw Error('DEV_CONFIG')
    used.add(name)
    return {
      name,
      executable,
      args,
      cwd: workspaceFolder(root, cwd.replace(/^\$\{workspaceFolder\}/, root)),
      port,
      env,
      autoPort,
      url: url?.href,
      autoVerify
    }
  })
}
export function launchCommand(profile: DevProfile): [string, string[]] {
  const { executable, args } = profile
  if (/^(npm|npx|yarn|pnpm|bun)(\.cmd)?$/i.test(executable) || /\.(cmd|bat)$/i.test(executable)) {
    // cmd wrappers get a deliberately small argument language. No shell expressions from JSON.
    if (![executable, ...args].every((s) => /^[\p{L}\p{N}_ .:/\\@=,+-]+$/u.test(s)))
      throw Error('DEV_CONFIG')
    const line = [executable, ...args].map((s) => (s.includes(' ') ? '"' + s + '"' : s)).join(' ')
    return [shellPaths().CMD!, ['/d', '/s', '/c', line]]
  }
  return [executable, args]
}
