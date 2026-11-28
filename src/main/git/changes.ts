import { createHash } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type {
  ChangesSummary,
  CommitInfo,
  DiffRequest,
  DiffResult,
  FileStat,
  FileStatus
} from '../../shared/git-types'
import { GitError, runGit } from './run-git'
import { repoState, resolveBase } from './repo-info'

const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'
const MAX_UNTRACKED = 200
const MAX_UNTRACKED_BYTES = 1024 * 1024
const MAX_COMMITS = 50
const SHA = /^[0-9a-f]{40}$/

/** `diff` arguments (before the revisions) shared by the patch, numstat and name-status reads. */
function diffArgs(mode: string[], req: DiffRequest): string[] {
  return ['diff', ...mode, '-M', ...(req.ignoreWhitespace ? ['-w'] : [])]
}

function quotePath(p: string): string {
  // eslint-disable-next-line no-control-regex
  if (!/[\x00-\x1f\x7f"\\]/.test(p)) return p
  // eslint-disable-next-line no-control-regex
  const body = p.replace(/[\x00-\x1f\x7f"\\]/g, (c) => {
    const named: Record<string, string> = { '\n': 'n', '\t': 't', '\r': 'r', '"': '"', '\\': '\\' }
    return named[c] ? `\\${named[c]}` : `\\${c.charCodeAt(0).toString(8).padStart(3, '0')}`
  })
  return `"${body}"`
}

/** A `git diff`-style new-file patch for an untracked file, read with fs (never through git). */
export function synthUntrackedPatch(
  root: string,
  rel: string
): { patch: string; additions: number; binary: boolean; skipped: boolean } {
  const skipped = { patch: '', additions: 0, binary: false, skipped: true }
  let buf: Buffer
  try {
    const abs = join(root, rel)
    const st = lstatSync(abs)
    if (!st.isFile() || st.size > MAX_UNTRACKED_BYTES) return skipped
    buf = readFileSync(abs)
  } catch {
    return skipped
  }
  const a = quotePath(`a/${rel}`)
  const b = quotePath(`b/${rel}`)
  const head = `diff --git ${a} ${b}\nnew file mode 100644\n`
  if (buf.includes(0)) {
    return {
      patch: `${head}Binary files /dev/null and ${b} differ\n`,
      additions: 0,
      binary: true,
      skipped: false
    }
  }
  const text = buf.toString('utf8')
  if (text === '') return { patch: head, additions: 0, binary: false, skipped: false }
  const endsNl = text.endsWith('\n')
  const lines = (endsNl ? text.slice(0, -1) : text).split('\n')
  const patch =
    `${head}--- /dev/null\n+++ ${b}\n@@ -0,0 +1,${lines.length} @@\n` +
    lines.map((l) => `+${l}\n`).join('') +
    (endsNl ? '' : '\\ No newline at end of file\n')
  return { patch, additions: lines.length, binary: false, skipped: false }
}

interface Counts {
  path: string
  oldPath?: string
  additions: number
  deletions: number
  binary: boolean
}

/** One `git diff --raw --numstat -z` read: raw records (`:<meta>\0<path>\0`) then numstat records. */
function parseRawNumstat(out: string): {
  counts: Counts[]
  kinds: Map<string, { status: FileStatus; oldPath?: string }>
} {
  const tok = out.split('\0')
  const res: Counts[] = []
  const kinds = new Map<string, { status: FileStatus; oldPath?: string }>()
  for (let i = 0; i < tok.length; i++) {
    const t = tok[i]
    if (!t) continue
    if (t[0] === ':') {
      const code = t.slice(t.lastIndexOf(' ') + 1)
      if (code[0] === 'R' || code[0] === 'C') {
        kinds.set(tok[i + 2], { status: 'R', oldPath: tok[i + 1] })
        i += 2
      } else {
        const status: FileStatus = code[0] === 'A' ? 'A' : code[0] === 'D' ? 'D' : 'M'
        kinds.set(tok[i + 1], { status })
        i += 1
      }
      continue
    }
    const m = /^(-|\d+)\t(-|\d+)\t([\s\S]*)$/.exec(t)
    if (!m) continue
    const binary = m[1] === '-'
    const c: Counts = {
      path: m[3],
      additions: binary ? 0 : Number(m[1]),
      deletions: binary ? 0 : Number(m[2]),
      binary
    }
    if (m[3] === '') {
      // Rename: "<a>\t<d>\t\0<old>\0<new>\0"
      c.oldPath = tok[i + 1]
      c.path = tok[i + 2]
      i += 2
    }
    res.push(c)
  }
  return { counts: res, kinds }
}

/** `git status --porcelain -z --untracked-files=all`: whether anything is changed, and the untracked paths. */
function parseStatus(out: string): { dirty: boolean; untracked: string[] } {
  const parts = out.split('\0').filter((p) => p !== '')
  const untracked: string[] = []
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]
    if (p.startsWith('?? ')) untracked.push(p.slice(3))
    else if (p[0] === 'R' || p[0] === 'C' || p[1] === 'R' || p[1] === 'C') i++
  }
  return { dirty: parts.length > 0, untracked }
}

async function commitList(
  root: string,
  range: string
): Promise<{ commits: CommitInfo[]; older: number }> {
  const [out, count] = await Promise.all([
    runGit(root, ['log', '-n', String(MAX_COMMITS), '--format=%H%x1f%at%x1f%an%x1f%s', range]),
    runGit(root, ['rev-list', '--count', range])
  ])
  const commits = out
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [sha, at, author, ...subject] = line.split('\x1f')
      return { sha, subject: subject.join('\x1f'), author, at: Number(at) }
    })
  return { commits, older: Math.max(0, (Number(count.trim()) || 0) - commits.length) }
}

const MAX_STAMPED = 500

/** Digest of size + mtime of the changed files, so an edit that keeps the line counts still shows. */
function fileStamp(root: string, files: FileStat[]): string {
  const h = createHash('sha1')
  files.slice(0, MAX_STAMPED).forEach((f) => {
    try {
      const st = lstatSync(join(root, f.path))
      h.update(`${f.path}\t${st.size}\t${st.mtimeMs}\n`)
    } catch {
      h.update(`${f.path}\t-\n`)
    }
  })
  return h.digest('hex').slice(0, 16)
}

async function compute(
  cwd: string,
  compare: string | null,
  req: DiffRequest,
  withPatch: boolean
): Promise<DiffResult> {
  if (req.scope === 'commit' && (typeof req.commit !== 'string' || !SHA.test(req.commit))) {
    throw new GitError('denied', 'a commit scope needs a full 40-character commit id')
  }
  const repo = await repoState(cwd)
  if (repo.kind !== 'repo') {
    return { repo, files: [], additions: 0, deletions: 0, dirty: false, patch: '' }
  }
  const root = repo.root
  const base = await resolveBase(root, compare)
  const hasHead = repo.head !== null

  let revs: string[]
  if (req.scope === 'commit') {
    const parents = (await runGit(root, ['rev-list', '--parents', '-n', '1', req.commit!]))
      .trim()
      .split(/\s+/)
    revs = [parents[1] ?? EMPTY_TREE, req.commit!]
  } else if (req.scope === 'uncommitted') {
    revs = [hasHead ? 'HEAD' : EMPTY_TREE]
  } else {
    // Unknown base (G2): compare with HEAD; the empty tree only when there is no commit at all.
    revs = [base.mergeBase ?? (hasHead ? 'HEAD' : EMPTY_TREE)]
  }
  const withUntracked = req.scope !== 'commit'

  const [rawNumstat, patch, statusOut, commitInfo] = await Promise.all([
    runGit(root, [...diffArgs(['--raw', '--numstat', '-z'], req), ...revs, '--']),
    withPatch
      ? runGit(root, [...diffArgs(['--no-color'], req), ...revs, '--'])
      : Promise.resolve(''),
    runGit(root, ['status', '--porcelain', '-z', '--untracked-files=all']),
    withPatch && hasHead
      ? commitList(root, base.mergeBase ? `${base.mergeBase}..HEAD` : 'HEAD')
      : Promise.resolve(null)
  ])

  const { counts, kinds } = parseRawNumstat(rawNumstat)
  const status = parseStatus(statusOut)
  const files: FileStat[] = counts.map((c) => {
    const k = kinds.get(c.path)
    const f: FileStat = {
      path: c.path,
      status: k?.status ?? 'M',
      additions: c.additions,
      deletions: c.deletions,
      binary: c.binary,
      untracked: false
    }
    const old = c.oldPath ?? k?.oldPath
    if (old !== undefined && f.status === 'R') f.oldPath = old
    return f
  })

  let fullPatch = patch
  const untracked = withUntracked ? [...status.untracked].sort() : []
  untracked.forEach((rel, i) => {
    const s = i < MAX_UNTRACKED ? synthUntrackedPatch(root, rel) : null
    files.push({
      path: rel,
      status: 'A',
      additions: s?.additions ?? 0,
      deletions: 0,
      binary: s?.binary ?? false,
      untracked: true,
      ...(!s || s.skipped ? { skipped: true } : {})
    })
    if (s && !s.skipped) fullPatch += (fullPatch && !fullPatch.endsWith('\n') ? '\n' : '') + s.patch
  })

  const result: DiffResult = {
    repo,
    base,
    files,
    additions: files.reduce((n, f) => n + f.additions, 0),
    deletions: files.reduce((n, f) => n + f.deletions, 0),
    dirty: status.dirty,
    stamp: fileStamp(root, files),
    patch: fullPatch
  }
  if (withPatch) {
    result.commits = commitInfo?.commits ?? []
    result.olderCommits = commitInfo?.older ?? 0
  }
  return result
}

/** Everything changed since the fork point: committed, staged, unstaged and untracked. */
export async function changesSummary(cwd: string, compare: string | null): Promise<ChangesSummary> {
  const { patch: _patch, ...summary } = await compute(cwd, compare, { scope: 'all' }, false)
  void _patch
  return summary
}

export function computeDiff(
  cwd: string,
  compare: string | null,
  req: DiffRequest
): Promise<DiffResult> {
  return compute(cwd, compare, req, true)
}
