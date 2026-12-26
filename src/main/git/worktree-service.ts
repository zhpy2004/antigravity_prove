import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, type PathLike } from 'node:fs'
import * as fsp from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import type { HostBroadcast } from '../../shared/ipc-contract'
import type { BranchList, RepoState, WorktreeRecord, WorktreeStep } from '../../shared/git-types'
import { countPorcelainZ, gcDecision, statusFingerprint } from '../../shared/worktree-gc'
import { defaultBranch, listBranches, repoState } from './repo-info'
import { GitError, runGit } from './run-git'
import {
  deleteBranchIfSafe,
  pathKey,
  removeTreeNoFollow,
  removeWorktree,
  strictlyInside
} from './safe-remove'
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
const REQUEST_ID = /^[A-Za-z0-9-]{8,64}$/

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
  /** When the session was archived (undefined: not archived). */
  archivedAt?: (sessionId: string) => number | undefined
  /** The session is loaded in this app right now. */
  isOpen?: (sessionId: string) => boolean
  /** Test seam; defaults to the real safe removal. */
  remove?: typeof removeWorktree
  /** Test seam for the deleting calls; defaults to node:fs/promises. */
  fsOps?: Pick<typeof fsp, 'unlink' | 'rmdir'>
  /** Test seam; defaults to runGit. */
  git?: typeof runGit
  /** Folders of all loaded sessions (a session opened without a recorded link). */
  loadedCwds?: () => string[]
}

/** Fingerprint recorded when the changes could not be read; no real status equals it. */
export const UNREADABLE = 'unreadable'

/** First check after this long, then every GC_EVERY_MS. */
const GC_FIRST_MS = 60_000
const GC_EVERY_MS = 6 * 3600_000
/** A worktree nobody ever attached a session to, or a half-made one, is a leftover after this. */
const LEFTOVER_MS = 24 * 3600_000

/** Creates worktrees for new sessions and reports progress; one AbortController per creation. */
export class WorktreeService {
  private running = new Map<string, AbortController>()
  private busyRepos = new Set<string>()
  /** Cancels that arrived before their create registered (consumed by that create). */
  private earlyCancels = new Set<string>()
  private gcBusy = false
  /** Records whose removal is running right now in this process. */
  private removing = new Set<string>()
  private gcFirst: ReturnType<typeof setTimeout> | null = null
  private gcEvery: ReturnType<typeof setInterval> | null = null

  constructor(private readonly d: WorktreeServiceDeps) {}

  /** Ordinary sessions share project files unless `createNew` requests a worktree. */
  async forkFolder(
    sessionId: string,
    cwd: string,
    title: string,
    createNew = false
  ): Promise<string> {
    this.assertNotRemoving(sessionId, cwd)
    const parent = this.d.store.byCwd(cwd, { includeRemoved: true })
    if (!parent) {
      if (!createNew) return cwd
      const repo = await repoState(cwd)
      if (repo.kind !== 'repo' || !repo.branch) throw Error('FORK_WORKTREE')
      this.assertNotRemoving(sessionId, cwd)
      const child = await this.createWorktree({
        folder: repo.root,
        sourceBranch: repo.branch,
        firstMessage: title
      })
      return child.cwd
    }
    if (parent.status !== 'ready') throw Error('FORK_WORKTREE')
    const repo = await repoState(cwd)
    if (repo.kind !== 'repo' || !repo.branch) throw Error('FORK_WORKTREE')
    this.assertNotRemoving(sessionId, cwd)
    const child = await this.createWorktree({
      folder: parent.originFolder,
      sourceBranch: repo.branch,
      firstMessage: title
    })
    return child.cwd
  }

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
    /** Renderer-chosen id: the record id and the id on every progress broadcast. */
    requestId?: string
  }): Promise<{ id: string; cwd: string }> {
    const id = o?.requestId === undefined ? randomUUID() : o.requestId
    if (typeof id !== 'string' || !REQUEST_ID.test(id))
      throw new GitError('denied', 'invalid request id')
    if (this.running.has(id) || this.d.store.byId(id))
      throw new GitError('denied', 'request id already in use')
    // Registered before any await, so a Stop that arrives right away finds it.
    const ctl = new AbortController()
    this.running.set(id, ctl)
    if (this.earlyCancels.delete(id)) ctl.abort()
    let repoKey: string | null = null
    try {
      return await this.create(o, id, ctl, (k) => (repoKey = k))
    } finally {
      this.running.delete(id)
      if (repoKey) this.busyRepos.delete(repoKey)
    }
  }

  private async create(
    o: { folder: string; sourceBranch: string; firstMessage: string },
    id: string,
    ctl: AbortController,
    setRepoKey: (k: string) => void
  ): Promise<{ id: string; cwd: string }> {
    const folder = str(o?.folder, 'folder')
    const sourceBranch = str(o.sourceBranch, 'source branch')
    const firstMessage =
      typeof o.firstMessage === 'string' ? o.firstMessage.slice(0, MAX_MESSAGE) : ''
    const state = await repoState(folder)
    if (state.kind !== 'repo')
      throw new GitError(state.kind === 'no_git' ? 'no_git' : 'not_repo', 'not a git repository')
    if (ctl.signal.aborted) {
      this.d.broadcast({ type: 'worktree', id, step: 'check', state: 'cancelled' })
      throw new GitError('cancelled', 'worktree creation was cancelled')
    }
    // One creation at a time per repository.
    const repoKey = state.commonDir.toLowerCase()
    if (this.busyRepos.has(repoKey))
      throw new GitError('failed', 'a worktree is already being created for this repository')
    this.busyRepos.add(repoKey)
    setRepoKey(repoKey)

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
    }
  }

  /** Stops a creation in progress; it cleans up after itself and ends as `cancelled`. */
  async cancelWorktree(id: string): Promise<void> {
    const key = str(id, 'worktree id')
    const ctl = this.running.get(key)
    if (ctl) ctl.abort()
    else if (REQUEST_ID.test(key) && this.earlyCancels.size < 64) this.earlyCancels.add(key)
  }

  async attachWorktreeSession(id: string, sessionId: string): Promise<void> {
    const rec = this.d.store.byId(str(id, 'worktree id'))
    if (!rec) throw new GitError('failed', 'unknown worktree')
    this.d.store.patch(rec.id, { sessionId: str(sessionId, 'session id') })
  }

  /**
   * The session in `cwd` was opened: if it lives in an app-made worktree, remember when, and link
   * the record to the session when an earlier attach never happened.
   */
  touch(cwd: string, now: number = Date.now(), sessionId?: string): void {
    const rec = this.d.store.byCwd(cwd)
    if (!rec || rec.status !== 'ready') return
    const link =
      sessionId !== undefined && rec.sessionId === undefined && !this.d.store.bySession(sessionId)
    this.d.store.patch(rec.id, { lastOpenedAt: now, ...(link ? { sessionId } : {}) })
  }

  /** Opening or unarchiving a session whose worktree is being deleted is refused. */
  assertNotRemoving(sessionId: string, cwd?: string): void {
    const rec =
      this.d.store.bySession(sessionId) ?? (cwd === undefined ? undefined : this.d.store.byCwd(cwd))
    if (rec && this.removing.has(rec.id))
      throw new Error(
        "This session's worktree is being cleaned up / 这个会话的 worktree 正在被清理"
      )
  }

  /**
   * What the changes contain (Ruling R25): the patch against HEAD (index only when there is no
   * commit yet) and each untracked file's size and mtime, so editing an already-dirty file again
   * changes the fingerprint. Throws when it cannot be read (the caller then treats it as unreadable).
   */
  private async contentDigest(git: typeof runGit, path: string, statusZ: string): Promise<string> {
    let hasHead = true
    try {
      await git(path, ['rev-parse', '--verify', '--quiet', 'HEAD'])
    } catch (e) {
      if (e instanceof GitError && e.code === 'failed') hasHead = false
      else throw e
    }
    const patch = await git(
      path,
      hasHead
        ? ['diff', 'HEAD', '--no-ext-diff', '--no-textconv', '--binary']
        : ['diff', '--cached', '--no-ext-diff', '--no-textconv', '--binary']
    )
    const untracked: string[] = []
    for (const p of statusZ.split('\0')) if (p.startsWith('?? ')) untracked.push(p.slice(3))
    untracked.sort()
    const stats: string[] = []
    for (const rel of untracked) {
      try {
        const st = await fsp.lstat(join(path, rel))
        if (st.isSymbolicLink()) continue
        stats.push(`${rel}\t${st.size}\t${st.mtimeMs}`)
      } catch {
        stats.push(`${rel}\t?`)
      }
    }
    return `${patch}\0${stats.join('\n')}`
  }

  /**
   * Changed files of a worktree, or null when they cannot be read reliably. A worktree whose
   * `.git` link is broken would report the main checkout, so the toplevel must be the worktree.
   */
  private async readChanges(
    rec: WorktreeRecord
  ): Promise<{ count: number; fingerprint: string | null } | null> {
    const git = this.d.git ?? runGit
    try {
      const top = (await git(rec.path, ['rev-parse', '--show-toplevel'])).trim()
      if (top === '' || pathKey(top) !== pathKey(rec.path)) return null
      const out = await git(rec.path, ['status', '--porcelain', '-z', '--untracked-files=all'])
      if (countPorcelainZ(out) === 0) return { count: 0, fingerprint: null }
      return {
        count: countPorcelainZ(out),
        fingerprint: statusFingerprint(out, await this.contentDigest(git, rec.path, out))
      }
    } catch {
      return null
    }
  }

  /**
   * Uncommitted changes in a session's worktree; null for a session without one. When the changes
   * cannot be read: `dirty: -1` with a fingerprint no real status ever equals.
   */
  async archiveCheck(
    sessionId: string
  ): Promise<{ dirty: number; fingerprint: string | null } | null> {
    const rec = this.d.store.bySession(str(sessionId, 'session id'))
    if (!rec || rec.status !== 'ready') return null
    const c = await this.readChanges(rec)
    if (!c) return { dirty: -1, fingerprint: UNREADABLE }
    return { dirty: c.count, fingerprint: c.fingerprint }
  }

  /** The session was archived: remember the time and the changes the user agreed to lose. */
  recordArchive(sessionId: string, at: number, confirmed: string | null): void {
    const rec = this.d.store.bySession(sessionId)
    if (!rec) return
    this.d.store.patch(rec.id, { archivedAt: at, archiveConfirmedDirty: confirmed ?? undefined })
  }

  recordUnarchive(sessionId: string): void {
    const rec = this.d.store.bySession(sessionId)
    if (rec) this.d.store.patch(rec.id, { archivedAt: undefined, archiveConfirmedDirty: undefined })
  }

  /** First check 1 minute after start, then every 6 hours. */
  start(): void {
    this.stop()
    const tick = (): void => {
      this.runGc(Date.now()).catch(() => {})
    }
    this.gcFirst = setTimeout(() => {
      this.gcFirst = null
      tick()
      this.gcEvery = setInterval(tick, GC_EVERY_MS)
      this.gcEvery.unref?.()
    }, GC_FIRST_MS)
    this.gcFirst.unref?.()
  }

  stop(): void {
    if (this.gcFirst) clearTimeout(this.gcFirst)
    if (this.gcEvery) clearInterval(this.gcEvery)
    this.gcFirst = null
    this.gcEvery = null
  }

  /**
   * The root recorded at creation, if it is plausible for this record (the worktree sits directly
   * in it, and it is `<repo>/.agy/worktrees` or `<customRoot>/<repoName>`); otherwise, and for
   * records from before it was recorded, the roots the current settings give.
   */
  private allowedRoots(rec: WorktreeRecord): string[] {
    const root = rec.allowedRoot
    if (
      root &&
      pathKey(dirname(rec.path)) === pathKey(root) &&
      (pathKey(root) === pathKey(join(rec.repoRoot, '.agy', 'worktrees')) ||
        basename(root).toLowerCase() === basename(rec.repoRoot).toLowerCase())
    )
      return [root]
    const roots = [join(rec.repoRoot, '.agy', 'worktrees')]
    const custom = this.d.settings().worktreeRoot
    if (custom) roots.push(join(resolve(custom), basename(rec.repoRoot)))
    return roots
  }

  /** Removes what is due, one record at a time; never twice at once. Only recorded worktrees. */
  async runGc(now: number): Promise<void> {
    if (this.gcBusy) return
    this.gcBusy = true
    try {
      for (const rec of this.d.store.all()) {
        try {
          if (await this.collect(rec, now)) this.d.broadcast({ type: 'sessions' })
        } catch {
          /* one record failing must not stop the others; it is tried again next time */
        }
      }
    } finally {
      this.gcBusy = false
    }
  }

  /** A session is loaded in (or inside) the worktree. */
  private inUse(rec: WorktreeRecord): boolean {
    if (rec.sessionId !== undefined && this.d.isOpen?.(rec.sessionId) === true) return true
    const k = pathKey(rec.path)
    return (this.d.loadedCwds?.() ?? []).some((c) => {
      const ck = pathKey(c)
      return ck === k || strictlyInside(c, rec.path)
    })
  }

  /**
   * Whether the record is due for removal right now. `fingerprint` is the status read for it
   * (`undefined`: a removal already approved and begun, no status needed). Synchronous, so it can
   * be repeated right before the record is marked `removing` with nothing able to interleave.
   */
  private due(rec: WorktreeRecord, now: number, fingerprint: string | null | undefined): boolean {
    const open = this.inUse(rec)
    const archivedAt = rec.sessionId === undefined ? undefined : this.d.archivedAt?.(rec.sessionId)
    if (rec.status === 'removing' && rec.removeStartedAt !== undefined) {
      // Deletion already began, so the folder is broken: finish it unless the session is open.
      return !open
    }
    const nested = this.d.store
      .all()
      .some(
        (o) =>
          o.id !== rec.id &&
          (o.status === 'ready' || o.status === 'creating') &&
          strictlyInside(o.path, rec.path)
      )
    if (fingerprint === undefined) return false
    if (rec.sessionId === undefined) {
      // Never linked to a session: a leftover once a day without being opened, if clean.
      const last = Math.max(rec.createdAt, rec.lastOpenedAt)
      return !open && !nested && fingerprint === null && now - last >= LEFTOVER_MS
    }
    return (
      gcDecision(
        { ...rec, status: 'ready' },
        { now, archivedAt, isOpen: open, statusFingerprint: fingerprint, nestedWorktree: nested }
      ) === 'remove'
    )
  }

  /** true when the record became `removed`. */
  private async collect(listed: WorktreeRecord, now: number): Promise<boolean> {
    if (this.running.has(listed.id)) return false
    let rec = this.d.store.byId(listed.id)
    if (!rec) return false
    if (rec.status === 'removing' && rec.removeStartedAt === undefined) {
      // Marked but nothing was deleted (a crash): back to ready, judged in full below.
      this.d.store.patch(rec.id, { status: 'ready' })
      rec = this.d.store.byId(rec.id)!
    }
    const approved = rec.status === 'removing' && rec.removeStartedAt !== undefined
    // A crash leftover `creating` is judged like `ready`, once 24 h old.
    const stuck = rec.status === 'creating'
    if (stuck && now - rec.createdAt < LEFTOVER_MS) return false
    if (rec.status !== 'ready' && !stuck && !approved) return false

    let fingerprint: string | null | undefined
    if (!approved) {
      // A missing directory has nothing to lose; anything else must be read reliably.
      if (!existsSync(rec.path)) fingerprint = null
      else {
        const c = await this.readChanges(rec)
        if (!c) return false
        fingerprint = c.fingerprint
      }
    }
    // The world may have changed during the awaits above: decide again, now, from fresh state.
    const fresh = this.d.store.byId(rec.id)
    if (!fresh || fresh.status !== rec.status || fresh.removeStartedAt !== rec.removeStartedAt)
      return false
    if (!this.due(fresh, now, fingerprint)) return false
    return this.removeRecorded(fresh, now)
  }

  private async removeRecorded(rec: WorktreeRecord, now: number): Promise<boolean> {
    // While this runs, a new open or unarchive is refused (see assertNotRemoving).
    this.removing.add(rec.id)
    try {
      this.d.store.patch(rec.id, { status: 'removing' })
      let began = false
      let result: 'removed' | 'busy' | 'nested' | 'denied' = 'denied'
      try {
        result = await (this.d.remove ?? removeWorktree)(
          { ...rec, status: 'removing' },
          {
            allowedRoots: this.allowedRoots(rec),
            emptyHooksDir: this.d.emptyHooksDir,
            // Recorded right before the first file goes: from then on the folder is broken.
            removeTree: async (dir) => {
              this.d.store.patch(rec.id, { removeStartedAt: now })
              began = true
              let deleted = 0
              const base = this.d.fsOps ?? fsp
              const counting = {
                lstat: fsp.lstat,
                readdir: fsp.readdir,
                unlink: async (p: PathLike) => (await base.unlink(p), void deleted++),
                rmdir: async (p: PathLike) => (await base.rmdir(p), void deleted++)
              }
              try {
                await removeTreeNoFollow(dir, counting)
              } catch (e) {
                if (deleted === 0) {
                  // Stopped before anything went: the tree is intact, so nothing has begun.
                  began = false
                  this.d.store.patch(rec.id, { removeStartedAt: rec.removeStartedAt })
                }
                throw e
              }
            }
          }
        )
      } catch {
        /* denied or unexpected */
      }
      if (result !== 'removed') {
        if (began || rec.removeStartedAt !== undefined) {
          // Deletion began: keep going on later runs, without re-reading the changes.
          this.d.store.patch(rec.id, { status: 'removing' })
          // The sidebar must now show the session as cleaned up, not offer a broken folder.
          if (began) this.d.broadcast({ type: 'sessions' })
        } else this.d.store.patch(rec.id, { status: rec.status })
        return false
      }
      try {
        await deleteBranchIfSafe(rec.repoRoot, rec.branch, { emptyHooksDir: this.d.emptyHooksDir })
      } catch {
        /* the branch stays; the worktree is gone either way */
      }
      this.d.store.patch(rec.id, { status: 'removed' })
      return true
    } finally {
      this.removing.delete(rec.id)
    }
  }
}
