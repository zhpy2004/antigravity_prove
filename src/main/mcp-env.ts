import { execFile } from 'node:child_process'
import { join } from 'node:path'

// The desktop may have been launched by a terminal with an older environment.
// Read only approved names. Keep values out of command lines, logs and process.env.
export function windowsUserEnv(keys: string[]): Promise<NodeJS.ProcessEnv> {
  if (
    process.platform !== 'win32' ||
    !keys.length ||
    keys.some((k) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(k))
  )
    return Promise.resolve({})
  const exe = join(
    process.env.SystemRoot || 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe'
  )
  const script = `
    $ErrorActionPreference = 'Stop'
    [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
    $values = @{}
    foreach ($key in $env:AGY_MCP_NAMES.Split(',')) {
      $value = [Environment]::GetEnvironmentVariable($key, 'User')
      if ($value) { $values[$key] = $value }
    }
    [Console]::Write((ConvertTo-Json -InputObject $values -Compress))
  `
  return new Promise((resolve) => {
    execFile(
      exe,
      ['-NoProfile', '-NonInteractive', '-Command', script],
      {
        windowsHide: true,
        timeout: 5000,
        encoding: 'utf8',
        env: { ...process.env, AGY_MCP_NAMES: keys.join(',') }
      },
      (error, stdout) => {
        if (error) return resolve({})
        try {
          resolve(JSON.parse(stdout))
        } catch {
          resolve({})
        }
      }
    )
  })
}
