import * as fs from 'node:fs'
import { dirname, win32 } from 'node:path'
import { normalizeAgyPath, normalizeCwd } from '../../shared/paths'
import type { HostBroadcast } from '../../shared/ipc-contract'
import { findPrUrls, isGhPrCreate, prCreatedTags } from '../../shared/agent-actions'
import type { ManagerEvent } from '../../shared/types'
import type {
  BranchList,
  ChangesSummary,
  DiffRequest,
  DiffResult,
  GhStatus,
  PrInfo,
  WorktreeRecord
} from '../../shared/git-types'
import { changesSummary as realChangesSummary, computeDiff as realComputeDiff } from './changes'
import { ghStatus as realGhStatus, githubOf, prForBranch as realPrForBranch } from './gh'
import { defaultBranch, listBranches, repoState } from './repo-info'
import { GitError, runGit, validateBranch } from './run-git'

/** IPC methods served by GitService (see index.ts dispatch). */
export const GIT_METHODS = [
  'gitChanges',
  'gitDiff',
  'gitBranches',
  'gitSetCompare',
  'gitPr',
  'openCompare',
  'revealPath',
  'openPath'
] as const
export type GitMethod = (typeof GIT_METHODS)[number]
export const isGitMethod = (m: string): m is GitMethod =>
  (GIT_METHODS as readonly string[]).includes(m)

interface SessionGit {
  compare?: string
  prs: PrInfo[]
}

const MAX_PRS = 20
const TAG_TAIL = 500

/** The only file types openPath launches (Ruling R24); everything else is revealed in the folder. */
const VIEW_EXT = new Set(
  '.txt .md .markdown .json .jsonc .yaml .yml .toml .ini .cfg .conf .csv .tsv .log .xml .png .jpg .jpeg .gif .webp .bmp .ico .svg .pdf'.split(
    ' '
  )
)

/** Lower-cased comparison key of a folder reported by agy (may be percent-encoded or `/E:/x`). */
function folderKey(p: string): string | null {
  const n = normalizeAgyPath(normalizeCwd(p))
  if (!/^[A-Za-z]:[\\/]|^\\\\/.test(n)) return null
  return win32
    .resolve(n)
    .replace(/[\\/]+$/, '')
    .toLowerCase()
}

/**
 * A renderer-supplied path, taken literally (no percent-decoding): it must start with a drive
 * letter or be UNC. Resolved once; that resolved path is what gets checked and handed to the shell.
 */
function resolveUserPath(p: unknown): string {
  if (typeof p !== 'string' || !/^[A-Za-z]:[\\/]|^\\\\[^\\/]/.test(p) || p.includes('\0'))
    throw new GitError('denied', 'path must be absolute')
  return win32.resolve(p)
}

/** Session ids and cwds come from the renderer: plain non-empty strings only. */
function checkIds(sessionId: unknown, cwd: unknown = 'x'): void {
  if (typeof sessionId !== 'string' || sessionId === '' || typeof cwd !== 'string')
    throw new GitError('denied', 'invalid session')
}

function isInside(path: string, folder: string): boolean {
  return path === folder || path.startsWith(folder.endsWith('\\') ? folder : folder + '\\')
}

/**
 * Git features for the renderer: changes, diff and branches per session, the per-session
 * compare branch (persisted), and reveal/open limited to folders of known sessions.
 */
export class GitService {
  private sessions = new Map<string, SessionGit>()
  /** sessionId -> cwd, from noteSession (in memory only; agy lists sessions with their cwd). */
  private cwds = new Map<string, string>()
  private inflight = new Map<string, Promise<unknown>>()
  /** Last chars of agent text per session, so a <pr-created> tag split across chunks is still seen. */
  private textTail = new Map<string, string>()
  /** sessionId + toolCallId -> whether that call is `gh pr create` (the command may only be on one update). */
  private prCalls = new Map<string, boolean>()
  /** Sessions whose history loadSession is replaying: those events are not new actions. */
  private loading = new Set<string>()

  constructor(
    private readonly d: {
      file: string
      broadcast: (e: HostBroadcast) => void
      shell: { showItemInFolder(p: string): void; openPath(p: string): Promise<string> }
      /** Opens an https URL in the system browser. */
      openExternal?: (url: string) => Promise<void>
      worktrees?: { byCwd(cwd: string): WorktreeRecord | undefined }
      /** Overridable for tests. */
      changesSummary?: typeof realChangesSummary
      computeDiff?: typeof realComputeDiff
      gh?: {
        status: (cwd: string) => Promise<GhStatus>
        prForBranch: (cwd: string, branch: string) => Promise<PrInfo | null>
      }
    }
  ) {
    try {
      const parsed = JSON.parse(fs.readFileSync(d.file, 'utf8'))
      if (parsed && typeof parsed === 'object' && parsed.sessions) {
        for (const [id, v] of Object.entries(parsed.sessions as Record<string, unknown>)) {
          if (!id || !v || typeof v !== 'object') continue
          const s = v as { compare?: unknown; prs?: unknown }
          this.sessions.set(id, {
            ...(typeof s.compare === 'string' ? { compare: s.compare } : {}),
            prs: Array.isArray(s.prs) ? (s.prs as PrInfo[]) : []
          })
        }
      }
    } catch {
      /* missing or corrupt: start empty; the file is only rewritten on the next change */
    }
  }

  beginLoad(sessionId: string): void {
    this.loading.add(sessionId)
    this.textTail.delete(sessionId)
  }

  endLoad(sessionId: string): void {
    this.loading.delete(sessionId)
    this.textTail.delete(sessionId)
  }

  noteSession(sessionId: string, cwd: string): void {
    this.cwds.set(sessionId, cwd)
  }

  private persist(): void {
    fs.mkdirSync(dirname(this.d.file), { recursive: true })
    const tmp = `${this.d.file}.tmp`
    fs.writeFileSync(
      tmp,
      JSON.stringify({ version: 1, sessions: Object.fromEntries(this.sessions) }),
      'utf8'
    )
    fs.renameSync(tmp, this.d.file)
  }

  /** Once a session's folder is known, the renderer may only ask about that folder. */
  private checkCwd(sessionId: string, cwd: string): void {
    const noted = this.cwds.get(sessionId)
    if (noted === undefined) return
    const a = folderKey(noted) ?? noted.toLowerCase()
    const b = folderKey(cwd) ?? cwd.toLowerCase()
    if (a !== b) throw new GitError('denied', 'folder does not belong to this session')
  }

  private compareFor(sessionId: string, cwd: string): string | null {
    return (
      this.sessions.get(sessionId)?.compare ?? this.d.worktrees?.byCwd(cwd)?.sourceBranch ?? null
    )
  }

  /** Concurrent identical calls share one computation. */
  private shared<T>(key: string, run: () => Promise<T>): Promise<T> {
    const hit = this.inflight.get(key)
    if (hit) return hit as Promise<T>
    const p = run().finally(() => this.inflight.delete(key))
    this.inflight.set(key, p)
    return p
  }

  async gitChanges(sessionId: string, cwd: string): Promise<ChangesSummary> {
    checkIds(sessionId, cwd)
    this.checkCwd(sessionId, cwd)
    const compare = this.compareFor(sessionId, cwd)
    return this.shared(`c\0${sessionId}\0${cwd}\0${compare}`, () =>
      (this.d.changesSummary ?? realChangesSummary)(cwd, compare)
    )
  }

  async gitDiff(sessionId: string, cwd: string, req: DiffRequest): Promise<DiffResult> {
    checkIds(sessionId, cwd)
    this.checkCwd(sessionId, cwd)
    const compare = this.compareFor(sessionId, cwd)
    return this.shared(`d\0${sessionId}\0${cwd}\0${compare}\0${JSON.stringify(req)}`, () =>
      (this.d.computeDiff ?? realComputeDiff)(cwd, compare, req)
    )
  }

  async gitBranches(cwd: string): Promise<BranchList> {
    const state = await repoState(cwd)
    if (state.kind !== 'repo') return { defaultBranch: null, local: [], remote: [] }
    return listBranches(state.root)
  }

  async gitSetCompare(sessionId: string, branch: string | null): Promise<void> {
    checkIds(sessionId)
    const cleared = branch === null
    if (!cleared && typeof branch !== 'string') throw new GitError('denied', 'invalid branch')
    const name = cleared ? null : validateBranch(branch)
    const cur = this.sessions.get(sessionId) ?? { prs: [] }
    if (name === null) delete cur.compare
    else cur.compare = name
    this.sessions.set(sessionId, cur)
    this.persist()
  }

  /** Records a PR on a session (deduped by URL, newest 20 kept), persists and broadcasts. */
  private addPr(sessionId: string, pr: PrInfo, broadcast: boolean): void {
    const cur = this.sessions.get(sessionId) ?? { prs: [] }
    const i = cur.prs.findIndex((p) => p.url === pr.url)
    if (i >= 0) cur.prs[i] = pr
    else cur.prs = [...cur.prs, pr].slice(-MAX_PRS)
    this.sessions.set(sessionId, cur)
    this.persist()
    if (broadcast) this.d.broadcast({ type: 'pr', sessionId, pr })
  }

  private async bindPr(sessionId: string, url: string, number: number): Promise<void> {
    const cwd = this.cwds.get(sessionId)
    if (!cwd) return
    const known = (): boolean => !!this.sessions.get(sessionId)?.prs.some((p) => p.url === url)
    if (known()) return
    let branch: string
    try {
      branch = (await runGit(cwd, ['symbolic-ref', '-q', '--short', 'HEAD'])).trim()
    } catch {
      return // detached HEAD, not a repo or no git: nothing to bind to
    }
    if (!branch || known()) return // known() again: another event may have bound it meanwhile
    this.addPr(sessionId, { url, number, branch }, true)
  }

  /**
   * Watches a session's events for the agent creating a PR: a `gh pr create` tool call whose output
   * holds the URL, or a `<pr-created>URL</pr-created>` tag in its text. Runs on the event path, so
   * it never throws and failures are silent.
   */
  onManagerEvent(e: ManagerEvent): void {
    try {
      if (!e || e.type !== 'update' || !this.cwds.has(e.sessionId)) return
      if (this.loading.has(e.sessionId)) return // history replay, not a new action
      const u = e.update as Record<string, unknown>
      const found: { url: string; number: number }[] = []
      if (u.sessionUpdate === 'agent_message_chunk') {
        const t = (u.content as { text?: unknown } | undefined)?.text
        if (typeof t !== 'string') return
        const buf = (this.textTail.get(e.sessionId) ?? '') + t
        // Keep only what follows the last complete tag: processed tags are never seen again.
        const end = buf.lastIndexOf('</pr-created>')
        this.textTail.set(
          e.sessionId,
          (end >= 0 ? buf.slice(end + '</pr-created>'.length) : buf).slice(-TAG_TAIL)
        )
        for (const url of prCreatedTags(buf)) {
          const f = findPrUrls(url)[0]
          if (f) found.push({ url: f.url, number: f.number })
        }
      } else if (u.sessionUpdate === 'tool_call' || u.sessionUpdate === 'tool_call_update') {
        const id = typeof u.toolCallId === 'string' ? `${e.sessionId}\0${u.toolCallId}` : null
        const cmd = (u.rawInput as { CommandLine?: unknown } | undefined)?.CommandLine
        if (id && typeof cmd === 'string') {
          this.prCalls.set(id, isGhPrCreate(cmd))
          if (this.prCalls.size > 200)
            this.prCalls.delete(this.prCalls.keys().next().value as string)
        }
        const output = (u.rawOutput as { output?: unknown } | undefined)?.output
        if (id && this.prCalls.get(id) && typeof output === 'string') {
          // gh prints the created PR's URL last; earlier URLs (e.g. from `gh pr list`) are not ours.
          const urls = findPrUrls(output)
          const last = urls[urls.length - 1]
          if (last) found.push({ url: last.url, number: last.number })
        }
      }
      for (const f of found) void this.bindPr(e.sessionId, f.url, f.number).catch(() => {})
    } catch {
      /* never break the event path */
    }
  }

  async gitPr(
    sessionId: string,
    cwd: string
  ): Promise<{
    gh: GhStatus
    branch: string | null
    pr: PrInfo | null
    pushed: boolean
    dirty: boolean
  }> {
    checkIds(sessionId, cwd)
    this.checkCwd(sessionId, cwd)
    const gh = await (this.d.gh?.status ?? realGhStatus)(cwd)
    const state = await repoState(cwd)
    if (state.kind !== 'repo') return { gh, branch: null, pr: null, pushed: false, dirty: false }
    const branch = state.branch
    let pr: PrInfo | null = null
    if (branch) {
      const prs = this.sessions.get(sessionId)?.prs ?? []
      pr = [...prs].reverse().find((p) => p.branch === branch) ?? null
      if (gh.installed && gh.authed && gh.github) {
        try {
          const fresh = await (this.d.gh?.prForBranch ?? realPrForBranch)(cwd, branch)
          if (fresh) {
            // Newly found, or the state moved on (merged, closed, no longer a draft).
            if (!pr || pr.url !== fresh.url || pr.state !== fresh.state)
              this.addPr(sessionId, fresh, !pr || pr.url !== fresh.url)
            pr = fresh
          }
        } catch {
          /* keep what we have */
        }
      }
    }
    let pushed = false
    if (branch) {
      try {
        await runGit(cwd, ['rev-parse', '--abbrev-ref', '@{u}'])
        pushed = (await runGit(cwd, ['rev-list', '--count', '@{u}..HEAD'])).trim() === '0'
      } catch {
        /* no upstream */
      }
    }
    let dirty = false
    try {
      dirty = (await runGit(cwd, ['status', '--porcelain'])).trim() !== ''
    } catch {
      /* unreadable: report clean */
    }
    return { gh, branch, pr, pushed, dirty }
  }

  /** Opens GitHub's compare page for the current branch, once it is fully pushed. */
  async openCompare(
    sessionId: string,
    cwd: string
  ): Promise<'opened' | 'not_pushed' | 'no_remote'> {
    checkIds(sessionId, cwd)
    this.checkCwd(sessionId, cwd)
    const github = await githubOf(cwd)
    if (!github) return 'no_remote'
    const state = await repoState(cwd)
    if (state.kind !== 'repo' || !state.branch) return 'not_pushed'
    const branch = validateBranch(state.branch)
    try {
      await runGit(cwd, ['rev-parse', '--abbrev-ref', '@{u}'])
      if ((await runGit(cwd, ['rev-list', '--count', '@{u}..HEAD'])).trim() !== '0')
        return 'not_pushed'
    } catch {
      return 'not_pushed' // no upstream
    }
    // The base follows the same rule as the diffs; a remote-branch pick arrives as "origin/x".
    const chosen = this.compareFor(sessionId, cwd) ?? (await defaultBranch(state.root)) ?? 'main'
    const base = validateBranch(chosen.replace(/^origin\//, ''))
    const url =
      `https://github.com/${github.owner}/${github.repo}/compare/` +
      `${encodeURIComponent(base)}...${encodeURIComponent(branch)}?expand=1`
    if (!this.d.openExternal) throw new GitError('failed', 'cannot open the browser')
    await this.d.openExternal(url)
    return 'opened'
  }

  /** The resolved path, once it is inside the cwd or repo root of a session we know. */
  private async assertKnown(path: unknown): Promise<string> {
    const full = resolveUserPath(path)
    const p = full.toLowerCase()
    for (const cwd of new Set(this.cwds.values())) {
      const c = folderKey(cwd)
      if (c && isInside(p, c)) return full
      try {
        const st = await repoState(cwd)
        if (st.kind === 'repo') {
          const r = folderKey(st.root)
          if (r && isInside(p, r)) return full
        }
      } catch {
        /* unreadable repo: only the cwd check applies */
      }
    }
    throw new GitError('denied', 'path is outside the known folders')
  }

  async revealPath(path: string): Promise<void> {
    this.d.shell.showItemInFolder(await this.assertKnown(path))
  }

  async openPath(path: string): Promise<void> {
    const full = await this.assertKnown(path)
    // Windows drops trailing dots/spaces and treats `:` as an alternate stream when opening, so
    // those names can hide an executable extension from the check.
    const base = win32.basename(full)
    if (
      /[. ]$/.test(base) ||
      base.includes(':') ||
      !VIEW_EXT.has(win32.extname(base).toLowerCase())
    ) {
      this.d.shell.showItemInFolder(full) // only known viewing types are launched
      return
    }
    const err = await this.d.shell.openPath(full)
    if (err) throw new GitError('failed', err)
  }
}
