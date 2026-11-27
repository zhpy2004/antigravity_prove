import { spawn as nodeSpawn, spawnSync } from 'node:child_process'

export interface LoginWindow {
  /** Resolves when the window's process exits (the user closed it, or close() was called). */
  done: Promise<number | null>
  /** Ends the window and everything started in it. */
  close(): void
}

interface Proc {
  pid?: number
  once(ev: 'exit', cb: (code: number | null) => void): unknown
  once(ev: 'error', cb: (e: Error) => void): unknown
}

/**
 * agy's own login for client apps ("ACP terminal auth"): `agy acp --login` in a real console.
 * It reads the authorization code from the console itself, never through a pipe, so it needs
 * its own window. `detached` alone gives a console program no console at all on Windows
 * (DETACHED_PROCESS), so cmd's `start` opens a new console window; `/wait` keeps cmd alive
 * until agy exits, so closing the tree from cmd also ends agy. The code never passes through
 * this app.
 */
export function openLoginWindow(o: {
  agyPath: string
  cwd: string
  spawn?: (cmd: string, args: string[], opts: Record<string, unknown>) => Proc
  killTree?: (pid: number) => void
}): LoginWindow {
  const spawn = o.spawn ?? (nodeSpawn as never)
  const child = spawn(
    'cmd.exe',
    ['/d', '/s', '/c', `"start "agy login" /wait "${o.agyPath}" acp --login"`],
    { cwd: o.cwd, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true }
  )
  const done = new Promise<number | null>((resolve) => {
    child.once('exit', (code) => resolve(code))
    child.once('error', () => resolve(null))
  })
  const killTree =
    o.killTree ??
    ((pid: number) => {
      if (process.platform === 'win32')
        spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true })
      else process.kill(-pid)
    })
  return {
    done,
    close: () => {
      if (child.pid) killTree(child.pid)
    }
  }
}
