import { execFileSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AgyCli } from '../../src/main/agy/agy-cli'
import { AppSettingsStore } from '../../src/main/app-settings'
import { searchFiles } from '../../src/main/file-search'
import { HostServices } from '../../src/main/host-services'
import { holdUntilDone } from '../../src/main/notify'
import { DEFAULT_SETTINGS } from '../../src/shared/app-settings'

// Fixes from the final review of block 1 (2026-11-27).

test('@ search returns non-ASCII paths readably (git quotes them by default)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fsu-'))
  writeFileSync(join(dir, '中文.md'), 'x')
  writeFileSync(join(dir, 'plain.ts'), 'x')
  execFileSync('git', ['init', '-q'], { cwd: dir })
  execFileSync('git', ['add', '.'], { cwd: dir })
  expect(await searchFiles(dir, '中')).toEqual(['中文.md'])
})

test('git is never started from the project folder (a planted git.exe there would run)', async () => {
  const calls: { cmd: string; args: string[]; cwd: string }[] = []
  const run = async (cmd: string, args: string[], cwd: string): Promise<string | null> => {
    calls.push({ cmd, args, cwd })
    return 'a.ts\0'
  }
  const project = 'C:\\untrusted\\repo'
  expect(await searchFiles(project, 'a', 50, run)).toEqual(['a.ts'])
  expect(calls[0].cwd).not.toBe(project)
  expect(calls[0].args.slice(0, 2)).toEqual(['-C', project])
  expect(calls[0].args).toContain('-z')
})

test('agyCli refuses anything that is not one of the six read-only commands', async () => {
  const run = vi.fn()
  const host = new HostServices({
    settings: new AppSettingsStore(join(mkdtempSync(join(tmpdir(), 'rf-')), 's.json')),
    cli: { run, changelog: vi.fn() } as never,
    broadcast: () => {},
    applyTheme: () => {}
  })
  await expect(host.agyCli('goal do X' as never)).rejects.toThrow(/not a read-only/i)
  expect(run).not.toHaveBeenCalled()
})

test('a login prompt on stderr is also detected as logged out', async () => {
  class P extends EventEmitter {
    stdout = new EventEmitter()
    stderr = new EventEmitter()
    killed = false
    kill(): boolean {
      this.killed = true
      this.emit('close', null)
      return true
    }
  }
  let proc!: P
  const cli = new AgyCli({
    agyPath: 'agy.exe',
    cwd: 'C:\\h',
    spawn: (() => (proc = new P())) as never
  })
  const r = cli.run('credits')
  proc.stderr.emit(
    'data',
    Buffer.from('Authentication required. Please visit the URL to log in:\n')
  )
  expect(await r).toMatchObject({ ok: false, reason: 'logged-out' })
  expect(proc.killed).toBe(true)
})

test('a corrupt settings file is moved aside at load, so later saves never destroy it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rfs-'))
  const f = join(dir, 'app-settings.json')
  writeFileSync(f, '{oops', 'utf8')
  const s = new AppSettingsStore(f)
  expect(s.get()).toEqual(DEFAULT_SETTINGS)
  const aside = readdirSync(dir).filter((n) => n.startsWith('app-settings.json.corrupt-'))
  expect(aside).toHaveLength(1)
  expect(readFileSync(join(dir, aside[0]), 'utf8')).toBe('{oops')
  s.patch({ lang: 'zh' })
  expect(readFileSync(join(dir, aside[0]), 'utf8')).toBe('{oops')
  expect(existsSync(f)).toBe(true)
})

test('a shown notification is held until clicked or closed (else Windows may drop its click)', () => {
  const held = new Set<object>()
  const a = new EventEmitter()
  const b = new EventEmitter()
  holdUntilDone(a, held)
  holdUntilDone(b, held)
  expect(held.size).toBe(2)
  a.emit('click')
  expect(held.has(a)).toBe(false)
  b.emit('close')
  expect(held.size).toBe(0)
})
