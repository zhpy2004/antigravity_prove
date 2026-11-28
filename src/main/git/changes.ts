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

function parseNumstat(out: string): Counts[] {
  const tok = out.split('\0')
  const res: Counts[] = []
  for (let i = 0; i < tok.length; i++) {
    const t = tok[i]
    if (!t) continue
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
  return res
}

function parseNameStatus(out: string): Map<string, { status: FileStatus; oldPath?: string }> {
  const tok = out.split('\0')
  const res = new Map<string, { status: FileStatus; oldPath?: string }>()
  for (let i = 0; i < tok.length; i++) {
    const code = tok[i]
    if (!code) continue
    if (code[0] === 'R' || code[0] === 'C') {
      res.set(tok[i + 2], { status: 'R', oldPath: tok[i + 1] })
      i += 2
    } else {
      const status: FileStatus = code[0] === 'A' ? 'A' : code[0] === 'D' ? 'D' : 'M'
      res.set(tok[i + 1], { status })
      i += 1
    }
  }
  return res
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
    revs = [base.mergeBase ?? EMPTY_TREE]
  }
  const withUntracked = req.scope !== 'commit'

  const [numstat, nameStatus, patch, status, untrackedOut, commitInfo] = await Promise.all([
    runGit(root, [...diffArgs(['--numstat', '-z'], req), ...revs, '--']),
    runGit(root, [...diffArgs(['--name-status', '-z'], req), ...revs, '--']),
    withPatch
      ? runGit(root, [...diffArgs(['--no-color'], req), ...revs, '--'])
      : Promise.resolve(''),
    runGit(root, ['status', '--porcelain']),
    withUntracked
      ? runGit(root, ['ls-files', '--others', '--exclude-standard', '-z'])
      : Promise.resolve(''),
    withPatch && hasHead
      ? commitList(root, base.mergeBase ? `${base.mergeBase}..HEAD` : 'HEAD')
      : Promise.resolve(null)
  ])

  const kinds = parseNameStatus(nameStatus)
  const files: FileStat[] = parseNumstat(numstat).map((c) => {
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
  const untracked = untrackedOut.split('\0').filter(Boolean).sort()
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
    dirty: status.trim() !== '',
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
