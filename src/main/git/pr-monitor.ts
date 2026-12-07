import { runGh } from './gh'
import type { GitService } from './git-service'
import type { PullStatus } from '../../shared/work'
import { maskText } from '../mcp-mask'

function safeLink(value: unknown): string | undefined {
  if (typeof value !== 'string') return
  try {
    const url = new URL(value)
    if (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      url.hostname === 'github.com'
    )
      return url.href
  } catch {
    return
  }
  return undefined
}
export function trustedComments(rows: unknown): PullStatus['comments'] {
  if (!Array.isArray(rows)) return []
  return rows
    .filter(
      (row) =>
        row?.user &&
        ['OWNER', 'MEMBER', 'COLLABORATOR'].includes(row.author_association) &&
        Number.isSafeInteger(row.id) &&
        typeof row.body === 'string' &&
        row.body.trim() &&
        typeof row.user.login === 'string'
    )
    .map((row) => ({
      id: row.id as number,
      author: row.user.login as string,
      body: maskText(row.body.slice(0, 1500))
    }))
    .slice(-30)
}
export async function readPull(
  git: GitService,
  id: string,
  cwd: string
): Promise<PullStatus | undefined> {
  const { gh, pr, branch } = await git.gitPr(id, cwd)
  if (!gh.github || !pr || !branch) return
  const repo = gh.github.owner + '/' + gh.github.repo
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !Number.isSafeInteger(pr.number) || pr.number < 1)
    throw Error('PR_ID')
  const [result, comments, reviews] = await Promise.all([
    runGh([
      'pr',
      'view',
      String(pr.number),
      '-R',
      repo,
      '--json',
      'title,url,headRefOid,headRefName,isCrossRepository,statusCheckRollup,state,autoMergeRequest'
    ]),
    runGh([
      'api',
      'repos/' + repo + '/pulls/' + pr.number + '/comments?per_page=100&sort=created&direction=desc'
    ]),
    runGh(['api', 'repos/' + repo + '/pulls/' + pr.number + '/reviews?per_page=100'])
  ])
  if (!result.ok) throw Error('PR_GH')
  const data = JSON.parse(result.stdout)
  if (
    data.isCrossRepository !== false ||
    data.headRefName !== branch ||
    !safeLink(data.url) ||
    !/^[a-f0-9]{40}$/i.test(data.headRefOid)
  )
    throw Error('PR_BINDING')
  const lines = [
    ...trustedComments(comments.ok ? JSON.parse(comments.stdout).reverse() : []),
    ...trustedComments(reviews.ok ? JSON.parse(reviews.stdout) : [])
  ]
  return {
    repo,
    number: pr.number,
    head: data.headRefOid,
    url: data.url,
    title: maskText(String(data.title).slice(0, 240)),
    state: data.state,
    merge: !!data.autoMergeRequest,
    fix: false,
    archive: false,
    comments: lines,
    checks: (Array.isArray(data.statusCheckRollup) ? data.statusCheckRollup : [])
      .slice(0, 100)
      .map((r: Record<string, string>) => ({
        name: maskText(String(r.name || r.context || 'CI').slice(0, 180)),
        state: String(r.conclusion || r.state || r.status || 'PENDING'),
        url: safeLink(r.detailsUrl || r.targetUrl)
      }))
  }
}
export function failing(pr: PullStatus): string[] {
  return pr.checks
    .filter((c) =>
      ['FAILURE', 'FAILED', 'ERROR', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE'].includes(
        c.state.toUpperCase()
      )
    )
    .map((c) => c.name)
}
export async function autoMerge(pr: PullStatus, on: boolean): Promise<void> {
  if (
    pr.state !== 'OPEN' ||
    !pr.checks.length ||
    (!pr.checks.some((c) =>
      ['PENDING', 'IN_PROGRESS', 'QUEUED', 'FAILURE', 'EXPECTED', 'ERROR', 'WAITING'].includes(
        c.state
      )
    ) &&
      on)
  ) {
    if (on) throw Error('PR_READY')
  }
  const args = on ? ['--auto', '--squash', '--match-head-commit', pr.head] : ['--disable-auto']
  const result = await runGh(['pr', 'merge', String(pr.number), '-R', pr.repo, ...args])
  if (!result.ok) throw Error('PR_GH')
}
