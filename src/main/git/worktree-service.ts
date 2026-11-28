import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import type { HostBroadcast } from '../../shared/ipc-contract'
import type { BranchList, RepoState, WorktreeStep } from '../../shared/git-types'
import { defaultBranch, listBranches, repoState } from './repo-info'
import { GitError } from './run-git'
import { createWorktree, type WorktreeStore } from './worktree'

/** IPC methods served by WorktreeService (see index.ts dispatch). */
export const WORKTREE_METHODS = [
  'repoInfo',
  'createWorktree',
  'cancelWorktree',
  'attachWorktreeSession'
] as const
export type WorktreeMethod = (typeof WORKTREE_METHODS)[number]
export const isWorktreeMethod = (m: string): m is WorktreeMethod =>
  (WORKTREE_METHODS as readonly string[]).includes(m)

const MAX_MESSAGE = 4000

function str(v: unknown, what: string): string {
  if (typeof v !== 'string' || v === '' || v.includes('\0'))
    throw new GitError('denied', `invalid ${what}`)
  return v
}

export interface WorktreeServiceDeps {
  store: WorktreeStore
  /** Read on every create, so a changed setting applies to the next worktree. */
  settings: () => { branchPrefix: string; worktreeRoot: string | null }
  /** An empty directory (created on demand) used as core.hooksPath. */
  emptyHooksDir: string
  broadcast: (e: HostBroadcast) => void
}

/** Creates worktrees for new sessions and reports progress; one AbortController per creation. */
export class WorktreeService {
  private running = new Map<string, AbortController>()
  private busyRepos = new Set<string>()

  constructor(private readonly d: WorktreeServiceDeps) {}

  async repoInfo(
    folder: string
  ): Promise<{ repo: RepoState; defaultBranch: string | null; branches: BranchList | null }> {
    const repo = await repoState(str(folder, 'folder'))
    if (repo.kind !== 'repo') return { repo, defaultBranch: null, branches: null }
    return {
      repo,
      defaultBranch: await defaultBranch(repo.root),
      branches: await listBranches(repo.root)
    }
  }

  async createWorktree(o: {
    folder: string
    sourceBranch: string
    firstMessage: string
  }): Promise<{ id: string; cwd: string }> {
    const folder = str(o?.folder, 'folder')
    const sourceBranch = str(o.sourceBranch, 'source branch')
    const firstMessage =
      typeof o.firstMessage === 'string' ? o.firstMessage.slice(0, MAX_MESSAGE) : ''
    const state = await repoState(folder)
    if (state.kind !== 'repo')
      throw new GitError(state.kind === 'no_git' ? 'no_git' : 'not_repo', 'not a git repository')
    // One creation at a time per repository.
    const repoKey = state.commonDir.toLowerCase()
    if (this.busyRepos.has(repoKey))
      throw new GitError('failed', 'a worktree is already being created for this repository')
    this.busyRepos.add(repoKey)

    const id = randomUUID()
    const ctl = new AbortController()
    this.running.set(id, ctl)
    let step: WorktreeStep = 'check'
    let truncated = false
    const send = (
      state: 'running' | 'done' | 'failed' | 'cancelled',
      extra: { error?: string; truncated?: boolean } = {}
    ): void => this.d.broadcast({ type: 'worktree', id, step, state, ...extra })
    try {
      mkdirSync(this.d.emptyHooksDir, { recursive: true })
      const s = this.d.settings()
      const rec = await createWorktree({
        id,
        folder,
        sourceBranch,
        firstMessage,
        branchPrefix: s.branchPrefix,
        worktreeRoot: s.worktreeRoot,
        emptyHooksDir: this.d.emptyHooksDir,
        store: this.d.store,
        signal: ctl.signal,
        onStep: (next) => {
          step = next
          if (next !== 'done') send('running')
        },
        onInclude: (r) => (truncated = r.truncated)
      })
      send('done', truncated ? { truncated: true } : {})
      return { id: rec.id, cwd: rec.cwd }
    } catch (e) {
      const cancelled = e instanceof GitError && e.code === 'cancelled'
      send(cancelled ? 'cancelled' : 'failed', {
        error: e instanceof Error ? e.message : String(e)
      })
      throw e
    } finally {
      this.running.delete(id)
      this.busyRepos.delete(repoKey)
    }
  }

  /** Stops a creation in progress; it cleans up after itself and ends as `cancelled`. */
  async cancelWorktree(id: string): Promise<void> {
    this.running.get(str(id, 'worktree id'))?.abort()
  }

  async attachWorktreeSession(id: string, sessionId: string): Promise<void> {
    const rec = this.d.store.byId(str(id, 'worktree id'))
    if (!rec) throw new GitError('failed', 'unknown worktree')
    this.d.store.patch(rec.id, { sessionId: str(sessionId, 'session id') })
  }

  /** The session in `cwd` was opened: if it lives in an app-made worktree, remember when. */
  touch(cwd: string, now: number = Date.now()): void {
    const rec = this.d.store.byCwd(cwd)
    if (rec && rec.status === 'ready') this.d.store.patch(rec.id, { lastOpenedAt: now })
  }
}
