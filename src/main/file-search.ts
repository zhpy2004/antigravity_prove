import { execFile } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gitEnv } from './git/run-git'

type Run = (cmd: string, args: string[], cwd: string) => Promise<string | null>

const SKIP = new Set(['.git', 'node_modules', 'out', 'dist', 'build'])
const WALK_MAX = 20_000

const defaultRun: Run = (cmd, args, cwd) =>
  new Promise((resolve) =>
    execFile(
      cmd,
      args,
      { cwd, env: gitEnv(), maxBuffer: 32 * 1024 * 1024, windowsHide: true },
      (err, out) => resolve(err ? null : out)
    )
  )

/** Relative paths ("/"-separated) under `dir`, skipping SKIP folders, at most WALK_MAX entries. */
function walk(dir: string): string[] {
  const out: string[] = []
  const stack = ['']
  let seen = 0
  while (stack.length && seen < WALK_MAX) {
    const rel = stack.pop()!
    let entries
    try {
      entries = readdirSync(join(dir, rel), { withFileTypes: true })
    } catch {
      continue
    }
    for (const e of entries) {
      if (++seen > WALK_MAX) break
      const p = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) {
        if (!SKIP.has(e.name)) stack.push(p)
      } else if (e.isFile()) out.push(p)
    }
  }
  return out
}

/**
 * Files for an `@` reference: in a git repo `git ls-files` (tracked + untracked, honouring
 * .gitignore), otherwise a bounded walk. Case-insensitive substring match; file-name matches
 * first, then path-only matches.
 */
export async function searchFiles(
  cwd: string,
  query: string,
  limit = 50,
  run: Run = defaultRun
): Promise<string[]> {
  // git is started outside the project: on Windows a git.exe planted in the project folder
  // would otherwise run first. -C points it at the folder; -z with quotePath=false keeps
  // non-ASCII names as they are (by default git prints them as "\344\270\255…").
  const listed = await run(
    'git',
    [
      '-C',
      cwd,
      '-c',
      'core.quotePath=false',
      'ls-files',
      '-z',
      '--cached',
      '--others',
      '--exclude-standard'
    ],
    tmpdir()
  )
  const files =
    listed === null
      ? walk(cwd)
      : listed
          .split('\0')
          .map((l) => l.trim())
          .filter(Boolean)
  const q = query.toLowerCase()
  const byName: string[] = []
  const byPath: string[] = []
  for (const f of files) {
    const lower = f.toLowerCase()
    if (!lower.includes(q)) continue
    const name = lower.slice(lower.lastIndexOf('/') + 1)
    ;(name.includes(q) ? byName : byPath).push(f)
  }
  return [...byName, ...byPath].slice(0, limit)
}
