export type GitScope = 'all' | 'uncommitted' | 'commit'
export interface DiffRequest {
  scope: GitScope
  commit?: string
  ignoreWhitespace?: boolean
}

export type RepoState =
  | { kind: 'no_git' }
  | { kind: 'not_repo' }
  | { kind: 'repo'; root: string; commonDir: string; branch: string | null; head: string | null }

export interface BaseInfo {
  branch: string
  ref: string
  mergeBase: string | null
  ahead: number
  behind: number
  unknown: boolean
  isDefault: boolean
}

export type FileStatus = 'A' | 'M' | 'D' | 'R'
export interface FileStat {
  path: string
  oldPath?: string
  status: FileStatus
  additions: number
  deletions: number
  binary: boolean
  untracked: boolean
  skipped?: boolean
}

export interface ChangesSummary {
  repo: RepoState
  base?: BaseInfo
  files: FileStat[]
  additions: number
  deletions: number
  dirty: boolean
  /** Size + mtime digest of the changed files: tells a content edit that keeps the line counts. */
  stamp?: string
}

export interface CommitInfo {
  sha: string
  subject: string
  author: string
  at: number
}

export interface DiffResult extends ChangesSummary {
  patch: string
  commits?: CommitInfo[]
  olderCommits?: number
}

export interface BranchList {
  defaultBranch: string | null
  local: string[]
  remote: string[]
}

export interface DiffLine {
  kind: 'add' | 'del' | 'ctx'
  text: string
  oldNo?: number
  newNo?: number
  noNewline?: boolean
}

export interface DiffHunk {
  header: string
  oldStart: number
  oldLines: number
  newStart: number
  newLines: number
  lines: DiffLine[]
}

export interface DiffFile {
  path: string
  oldPath?: string
  status: FileStatus
  binary: boolean
  submodule: boolean
  hunks: DiffHunk[]
  additions: number
  deletions: number
  patchBytes: number
}

export interface GhStatus {
  installed: boolean
  authed: boolean
  github: { owner: string; repo: string } | null
}

export interface PrInfo {
  url: string
  number: number
  branch: string
  state?: 'OPEN' | 'DRAFT' | 'MERGED' | 'CLOSED'
}

export interface ReviewComment {
  id: string
  path: string
  startLine: number
  endLine: number
  side: 'new' | 'old'
  kind: 'addition' | 'deletion' | 'context'
  code: string
  body: string
  outdated?: boolean
}

export type WorktreeStatus = 'creating' | 'ready' | 'removing' | 'removed' | 'failed'
export interface WorktreeRecord {
  id: string
  path: string
  cwd: string
  originFolder: string
  repoRoot: string
  branch: string
  sourceBranch: string
  startRef: string
  sessionId?: string
  createdAt: number
  lastOpenedAt: number
  status: WorktreeStatus
  archivedAt?: number
  /** Status fingerprint. */
  archiveConfirmedDirty?: string
  /** The root this worktree was created under; the only root its removal is allowed in. */
  allowedRoot?: string
  /** Set once a cleanup was approved and began: later runs continue it without re-checking. */
  removeStartedAt?: number
}

export type WorktreeStep = 'check' | 'exclude' | 'add' | 'checkout' | 'include' | 'done'
