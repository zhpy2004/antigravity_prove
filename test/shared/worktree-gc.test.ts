import { describe, expect, it } from 'vitest'
import type { WorktreeRecord } from '../../src/shared/git-types'
import {
  GC_AFTER_MS,
  countPorcelainZ,
  gcDecision,
  statusFingerprint
} from '../../src/shared/worktree-gc'

const DAY = 24 * 3600_000
const NOW = 100 * DAY

const rec = (over: Partial<WorktreeRecord> = {}): WorktreeRecord => ({
  id: 'w1',
  path: 'E:/r/.agy/worktrees/a',
  cwd: 'E:/r/.agy/worktrees/a',
  originFolder: 'E:/r',
  repoRoot: 'E:/r',
  branch: 'agy/a',
  sourceBranch: 'main',
  startRef: 'abc',
  sessionId: 's1',
  createdAt: 0,
  lastOpenedAt: 0,
  status: 'ready',
  ...over
})
const base = { now: NOW, isOpen: false, statusFingerprint: null, nestedWorktree: false }

describe('gcDecision', () => {
  it('keeps a worktree whose session is not archived', () => {
    expect(gcDecision(rec(), base)).toBe('keep')
  })
  it('waits inside the 30 days', () => {
    expect(gcDecision(rec(), { ...base, archivedAt: NOW - 29 * DAY })).toBe('wait')
  })
  it('removes a clean one after 31 days', () => {
    expect(gcDecision(rec(), { ...base, archivedAt: NOW - 31 * DAY })).toBe('remove')
    expect(GC_AFTER_MS).toBe(30 * DAY)
  })
  it('opening resets the clock', () => {
    const r = rec({ lastOpenedAt: NOW - 5 * DAY })
    expect(gcDecision(r, { ...base, archivedAt: NOW - 40 * DAY })).toBe('wait')
  })
  it('waits while the session is open', () => {
    expect(gcDecision(rec(), { ...base, archivedAt: NOW - 40 * DAY, isOpen: true })).toBe('wait')
  })
  it('removes changes that were confirmed at archive, keeps any other', () => {
    const r = rec({ archiveConfirmedDirty: 'fp1' })
    const o = { ...base, archivedAt: NOW - 31 * DAY }
    expect(gcDecision(r, { ...o, statusFingerprint: 'fp1' })).toBe('remove')
    expect(gcDecision(r, { ...o, statusFingerprint: 'fp2' })).toBe('keep')
    expect(gcDecision(rec(), { ...o, statusFingerprint: 'fp1' })).toBe('keep')
  })
  it('keeps one with another worktree inside', () => {
    expect(gcDecision(rec(), { ...base, archivedAt: NOW - 31 * DAY, nestedWorktree: true })).toBe(
      'keep'
    )
  })
  it('keeps anything not ready', () => {
    for (const status of ['creating', 'removing', 'removed', 'failed'] as const)
      expect(gcDecision(rec({ status }), { ...base, archivedAt: NOW - 31 * DAY })).toBe('keep')
  })
})

describe('statusFingerprint', () => {
  it('is null for a clean tree', () => {
    expect(statusFingerprint('')).toBeNull()
  })
  it('is stable for the same content and differs otherwise', () => {
    const a = ' M a.txt\0?? b.txt\0'
    expect(statusFingerprint(a)).toBe(statusFingerprint('?? b.txt\0 M a.txt\0'))
    expect(statusFingerprint(a)).not.toBeNull()
    expect(statusFingerprint(a)).not.toBe(statusFingerprint(' M a.txt\0?? c.txt\0'))
    expect(statusFingerprint(a)).not.toBe(statusFingerprint(' M a.txt\0'))
  })
  it('covers the content digest and is versioned so older path-only fingerprints never match', () => {
    const a = ' M a.txt\0'
    expect(statusFingerprint(a, 'patch 1')).not.toBe(statusFingerprint(a, 'patch 2'))
    expect(statusFingerprint(a, 'patch 1')).toBe(statusFingerprint(a, 'patch 1'))
    expect(statusFingerprint(a, 'x')).toMatch(/^v2:1:/)
  })
  it('counts a rename as one file', () => {
    expect(countPorcelainZ('R  new.txt\0old.txt\0 M a.txt\0')).toBe(2)
  })
})
