import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { searchFiles } from '../../src/main/file-search'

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
