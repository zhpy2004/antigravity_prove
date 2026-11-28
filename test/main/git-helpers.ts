import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

export interface TempRepo {
  dir: string
  git(...args: string[]): string
  write(rel: string, text: string): void
  cleanup(): void
}

/**
 * A real git repo under os.tmpdir() on branch `main`, with local identity and no CRLF conversion
 * so results do not depend on the machine's global git config. `commits` empty commits' worth of
 * files are made (default 1); 0 leaves the repo empty.
 */
export function makeRepo(o: { commits?: number } = {}): TempRepo {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'agy-git-')))
  const git = (...args: string[]): string =>
    execFileSync('git', args, {
      cwd: dir,
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    })
  const write = (rel: string, text: string): void => {
    const p = join(dir, rel)
    mkdirSync(dirname(p), { recursive: true })
    writeFileSync(p, text)
  }
  git('init', '-q', '-b', 'main')
  git('config', 'user.name', 'Test')
  git('config', 'user.email', 'test@example.com')
  git('config', 'core.autocrlf', 'false')
  git('config', 'commit.gpgsign', 'false')
  for (let i = 1; i <= (o.commits ?? 1); i++) {
    write('a.txt', `line ${i}\n`)
    git('add', '-A')
    git('commit', '-q', '-m', `c${i}`)
  }
  return {
    dir,
    git,
    write,
    cleanup: () => rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  }
}
