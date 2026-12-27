import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FileSearchIndex, searchFiles } from '../../src/main/file-search'

function tree(files: string[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'fsearch-'))
  for (const f of files) {
    mkdirSync(join(dir, f, '..'), { recursive: true })
    writeFileSync(join(dir, f), 'x')
  }
  return dir
}

test('in a git repo: tracked and untracked files, but not ignored ones', async () => {
  const dir = tree(['src/parser.ts', 'docs/notes.md', 'ignored.txt', 'node_modules/x/parse.js'])
  writeFileSync(join(dir, '.gitignore'), 'ignored.txt\nnode_modules/\n')
  execFileSync('git', ['init', '-q'], { cwd: dir })
  execFileSync('git', ['add', 'src/parser.ts', '.gitignore'], { cwd: dir })
  expect(await searchFiles(dir, 'par')).toEqual(['src/parser.ts'])
  expect(await searchFiles(dir, 'notes')).toEqual(['docs/notes.md'])
  expect(await searchFiles(dir, 'ignored')).toEqual([])
})

test('outside git: walks the folder, skipping build and dependency folders', async () => {
  const dir = tree([
    'src/parser.ts',
    'node_modules/p/parser.js',
    'out/parser.js',
    'dist/parser.js',
    'build/parser.js',
    '.git/parser'
  ])
  const run = async (): Promise<string | null> => null // not a repo / no git
  expect(await searchFiles(dir, 'parser', 50, run)).toEqual(['src/parser.ts'])
})

test('file-name matches come before folder-only matches; case does not matter; limit', async () => {
  const dir = tree(['parser/index.ts', 'src/Parser.ts', 'a1.txt', 'a2.txt', 'a3.txt'])
  const run = async (): Promise<string | null> => null
  expect(await searchFiles(dir, 'parser', 50, run)).toEqual(['src/Parser.ts', 'parser/index.ts'])
  expect(await searchFiles(dir, 'a', 2, run)).toHaveLength(2)
})

test('an empty query lists files too (up to the limit)', async () => {
  const dir = tree(['one.ts', 'two.ts'])
  const run = async (): Promise<string | null> => null
  expect((await searchFiles(dir, '', 50, run)).sort()).toEqual(['one.ts', 'two.ts'])
})

test('an inherited GIT_DIR does not redirect the file listing to another repository', async () => {
  const other = tree(['other.ts'])
  execFileSync('git', ['init', '-q'], { cwd: other })
  execFileSync('git', ['add', 'other.ts'], { cwd: other })
  const dir = tree(['mine.ts'])
  execFileSync('git', ['init', '-q'], { cwd: dir })
  execFileSync('git', ['add', 'mine.ts'], { cwd: dir })
  const old = process.env.GIT_DIR
  process.env.GIT_DIR = join(other, '.git')
  try {
    expect(await searchFiles(dir, 'mine')).toEqual(['mine.ts'])
    expect(await searchFiles(dir, 'other')).toEqual([])
  } finally {
    if (old === undefined) delete process.env.GIT_DIR
    else process.env.GIT_DIR = old
  }
})

test('fuzzy ranking matches subsequences and prefers filename exact > path exact > filename fuzzy > path fuzzy', async () => {
  const dir = tree([
    'src/parser.ts',
    'parser/index.ts',
    'src/components/MentionMenu.tsx',
    'docs/p-r-s-notes.md',
    'pr/something.ts'
  ])
  const run = async (): Promise<string | null> => null
  const prsMatches = await searchFiles(dir, 'prs', 50, run)
  // Filename fuzzy matches appear before path-only fuzzy matches.
  expect(prsMatches.slice(0, 2).sort()).toEqual(['docs/p-r-s-notes.md', 'src/parser.ts'])
  expect(prsMatches.slice(2)).toContain('pr/something.ts')
  expect(prsMatches.slice(2)).toContain('parser/index.ts')
  expect(await searchFiles(dir, 'mmenu', 50, run)).toEqual(['src/components/MentionMenu.tsx'])
  // Exact filename match > exact path match > fuzzy filename match
  const parserDir = tree(['src/Parser.ts', 'parser/index.ts', 'src/prsr.ts'])
  expect(await searchFiles(parserDir, 'parser', 50, run)).toEqual([
    'src/Parser.ts',
    'parser/index.ts'
  ])
})

test('FileSearchIndex caches root listings within TTL, coalesces concurrent scans, and invalidates on expiry or teardown', async () => {
  const dir = tree(['src/alpha.ts', 'src/beta.ts'])
  let clock = 1_000
  let spawns = 0
  let release: ((value: string | null) => void) | null = null
  const watchClose = vi.fn()
  const idx = new FileSearchIndex({
    now: () => clock,
    ttlMs: 10_000,
    watch: () => ({ close: watchClose }),
    run: () => {
      spawns++
      if (spawns === 1) {
        return new Promise((resolve) => {
          release = resolve
        })
      }
      return Promise.resolve('src/alpha.ts\0src/gamma.ts\0')
    }
  })

  // Concurrent queries coalesce to one scan
  const p1 = idx.search(dir, 'al')
  const p2 = idx.search(dir, 'be')
  release!('src/alpha.ts\0src/beta.ts\0')
  expect(await p1).toEqual(['src/alpha.ts'])
  expect(await p2).toEqual(['src/beta.ts'])
  expect(spawns).toBe(1)

  // Repeat queries inside TTL reuse cached index (no new spawns)
  clock += 5_000
  expect(await idx.search(dir, 'alp')).toEqual(['src/alpha.ts'])
  expect(spawns).toBe(1)

  // After TTL expiry, next query refreshes and picks up newly created file
  writeFileSync(join(dir, 'src/gamma.ts'), 'x')
  clock += 10_001
  expect(await idx.search(dir, 'gam')).toEqual(['src/gamma.ts'])
  expect(spawns).toBe(2)

  // reset() and dispose() close watchers cleanly and clear caches
  idx.reset()
  expect(watchClose).toHaveBeenCalled()
  idx.dispose()
})

test('FileSearchIndex invalidates cache when watcher fires and ignores stale in-flight scan after reset', async () => {
  const dir = tree(['old.ts', 'fresh.ts'])
  let onChange: (() => void) | null = null
  let call = 0
  let resolveSlow: ((v: string | null) => void) | null = null
  const idx = new FileSearchIndex({
    watch: (_path, cb) => {
      onChange = cb
      return { close: vi.fn() }
    },
    run: () => {
      call++
      if (call === 1) return Promise.resolve('old.ts\0')
      if (call === 2)
        return new Promise((resolve) => {
          resolveSlow = resolve
        })
      return Promise.resolve('fresh.ts\0')
    }
  })
  expect(await idx.search(dir, 'old')).toEqual(['old.ts'])
  onChange?.()
  const stalePromise = idx.search(dir, 'old')
  idx.reset()
  resolveSlow?.('old.ts\0')
  await stalePromise
  expect(await idx.search(dir, 'fresh')).toEqual(['fresh.ts'])
  expect(call).toBe(3)
  idx.dispose()
})

test('FileSearchIndex covers primary cwd plus Workspace Scope additionalDirectories and excludes escaping/symlink paths', async () => {
  const primary = tree(['src/local.ts'])
  const extra = tree(['shared/helper.ts'])
  const outside = tree(['secret.txt'])
  const escapedLink = join(extra, 'escape-dir')
  let createdSymlink = false
  try {
    symlinkSync(outside, escapedLink, 'junction')
    createdSymlink = true
  } catch {
    // Some Windows environments disallow creating symlinks without privilege
  }

  const idx = new FileSearchIndex({
    watch: () => ({ close: vi.fn() }),
    run: (_cmd, args) => {
      const root = args[1]
      if (root === primary) return Promise.resolve('src/local.ts\0../outside/secret.txt\0')
      return Promise.resolve('shared/helper.ts\0escape-dir/secret.txt\0')
    }
  })

  const extraNorm = extra.replace(/\\/g, '/')
  const results = await idx.search(primary, '', { additionalDirectories: [extra, outside] })
  expect(results).toContain('src/local.ts')
  expect(results).toContain(`${extraNorm}/shared/helper.ts`)
  expect(results.some((r) => r.includes('..'))).toBe(false)
  if (createdSymlink) {
    expect(results.some((r) => r.includes('escape-dir'))).toBe(false)
  }

  // Ranking uses basename/relative path inside extra root, not parent temp folder name
  const matches = await idx.search(primary, 'helper', { additionalDirectories: [extra] })
  expect(matches).toEqual([`${extraNorm}/shared/helper.ts`])

  // Non-existent / invalid extra roots never break primary results
  expect(
    await idx.search(primary, 'local', { additionalDirectories: [join(outside, 'missing-dir')] })
  ).toEqual(['src/local.ts'])

  // Escaped symlink root is skipped
  if (createdSymlink) {
    expect(await idx.search(primary, 'secret', { additionalDirectories: [escapedLink] })).toEqual(
      []
    )
  }
  idx.dispose()
})

test('FileSearchIndex forgetRoots closes watchers and drops caches symmetrically', async () => {
  const dir = tree(['a.ts'])
  const close = vi.fn()
  let spawns = 0
  const idx = new FileSearchIndex({
    watch: () => ({ close }),
    run: () => {
      spawns++
      return Promise.resolve('a.ts\0')
    }
  })
  expect(await idx.search(dir, 'a')).toEqual(['a.ts'])
  expect(spawns).toBe(1)
  idx.forgetRoots([dir])
  expect(close).toHaveBeenCalledTimes(1)
  expect(await idx.search(dir, 'a')).toEqual(['a.ts'])
  expect(spawns).toBe(2)
  idx.dispose()
})

test('FileSearchIndex passes core.fsmonitor=false, caps git ls-files at 20,000, skips symlinked .git watcher, and preserves shared active roots on forgetRoots', async () => {
  const dir = tree(['a.ts'])
  const gitLink = join(dir, '.git')
  const outsideGit = tree(['index'])
  let linkedGit = false
  try {
    symlinkSync(outsideGit, gitLink, 'junction')
    linkedGit = true
  } catch {
    // Some Windows environments disallow junctions/symlinks.
  }

  let seenArgs: string[] = []
  const watchedTargets: string[] = []
  const close = vi.fn()
  const manyEntries = Array.from({ length: 20_050 }, (_, i) => `f-${i}.ts`).join('\0')
  const idx = new FileSearchIndex({
    watch: (target) => {
      watchedTargets.push(target)
      return { close }
    },
    run: (_cmd, args) => {
      seenArgs = args
      return Promise.resolve(manyEntries)
    }
  })

  await idx.search(dir, 'f-', { limit: 1 })
  expect(seenArgs).toContain('core.fsmonitor=false')
  if (linkedGit) {
    expect(watchedTargets).toEqual([dir])
  }

  // forgetRoots keeps roots still referenced by another active session
  idx.forgetRoots([dir], [dir])
  expect(close).not.toHaveBeenCalled()
  idx.forgetRoots([dir], [])
  expect(close).toHaveBeenCalledTimes(1)
  idx.dispose()

  // Cap check: parsed entries are capped at 20,000
  const cappedIdx = new FileSearchIndex({
    watch: () => null,
    run: () => Promise.resolve(manyEntries)
  })
  const all = await cappedIdx.search(dir, 'f-', { limit: 25_000 })
  expect(all.length).toBeLessThanOrEqual(20_000)
  cappedIdx.dispose()
})
