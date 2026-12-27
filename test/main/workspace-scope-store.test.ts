import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  normalizeAdditionalDirectories,
  validateWorkspaceDirectory,
  WorkspaceScopeStore
} from '../../src/main/workspace-scope-store'
import { assertJsonStoreContract } from './json-store-contract'

const tempDirs: string[] = []
function makeTemp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true, maxRetries: 3 })
  }
})

assertJsonStoreContract('WorkspaceScopeStore', {
  fileName: 'workspace-scope.json',
  create: (filePath, io) => new WorkspaceScopeStore(filePath, io),
  writeSample: (store) => {
    store.set('11111111-1111-4111-8111-111111111111', ['C:\\extra'])
  },
  readCount: (store) => store.ids().length,
  writePrototypeKey: (store, key) => {
    store.set(key, ['C:\\polluted'])
  }
})

describe('normalizeAdditionalDirectories', () => {
  it('normalizes paths, deduplicates case-insensitively on Windows paths, excludes primary cwd, and drops invalid entries', () => {
    const out = normalizeAdditionalDirectories('C:\\Primary\\Repo\\', [
      'c:/primary/repo',
      'C:/Shared/Lib/',
      'c:\\shared\\lib',
      'relative/dir',
      '',
      '   ',
      'C:\\bad\0dir',
      'D:\\Docs'
    ])
    expect(out).toEqual(['C:\\Shared\\Lib', 'D:\\Docs'])
  })
})

describe('validateWorkspaceDirectory', () => {
  it('accepts an existing real directory and normalizes trailing separators', () => {
    const dir = makeTemp('ws-valid-')
    expect(validateWorkspaceDirectory(`${dir}\\`)).toBe(dir)
  })

  it('rejects empty, relative, NUL, newline, device-prefix, missing, file, and symlink/junction paths', () => {
    const base = makeTemp('ws-invalid-')
    const targetDir = join(base, 'target')
    const filePath = join(base, 'note.txt')
    const linkDir = join(base, 'link')
    mkdirSync(targetDir)
    writeFileSync(filePath, 'hi', 'utf8')
    symlinkSync(targetDir, linkDir, process.platform === 'win32' ? 'junction' : 'dir')

    for (const bad of [
      '',
      '   ',
      'relative/path',
      'C:\\has\0nul',
      'C:\\has\nnewline',
      '\\\\.\\pipe\\foo',
      '\\\\?\\C:\\foo',
      join(base, 'missing'),
      filePath,
      linkDir
    ]) {
      expect(() => validateWorkspaceDirectory(bad), String(bad)).toThrow('WORKSPACE_DIR_INVALID')
    }
  })
})

describe('WorkspaceScopeStore persistence', () => {
  it('persists normalized additional directories per session and removes entries cleanly', () => {
    const base = makeTemp('ws-store-')
    const file = join(base, 'workspace-scope.json')
    const sid = '11111111-1111-4111-8111-111111111111'
    const store = new WorkspaceScopeStore(file)
    expect(store.get(sid)).toEqual([])
    expect(store.set(sid, ['C:/Lib/', 'c:\\lib', 'D:\\Tools'])).toEqual(['C:\\Lib', 'D:\\Tools'])

    const reloaded = new WorkspaceScopeStore(file)
    expect(reloaded.get(sid)).toEqual(['C:\\Lib', 'D:\\Tools'])
    expect(reloaded.ids()).toEqual([sid])

    expect(reloaded.set(sid, [])).toEqual([])
    expect(reloaded.ids()).toEqual([])

    reloaded.set(sid, ['C:\\Lib'])
    expect(reloaded.removeSession(sid)).toBe(true)
    expect(reloaded.removeSession(sid)).toBe(false)
    expect(new WorkspaceScopeStore(file).get(sid)).toEqual([])
  })
})
