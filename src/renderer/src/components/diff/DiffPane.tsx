import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { AppSettings } from '../../../../shared/app-settings'
import type {
  ChangesSummary,
  DiffFile,
  DiffRequest,
  FileStat,
  GitScope,
  ReviewComment
} from '../../../../shared/git-types'
import type { AgyApi } from '../../../../shared/ipc-contract'
import type { SessionView } from '../../../../shared/types'
import { requestSubmitComments, useComments } from '../../comments-store'
import { useGitDiff, type PrState } from '../../git-store'
import { useI18n, type MessageKey } from '../../i18n'
import { isEditableOrModal } from '../../keyboard-guard'
import {
  getDiffOverrides,
  getDiffScroll,
  setDiffOverrides,
  setDiffScroll,
  useViewedFiles
} from '../../session-continuity'
import { CommentCard } from './CommentBox'
import { DiffFileBlock } from './DiffFileBlock'
import { DiffToolbar } from './DiffToolbar'
import { PrButton } from './PrButton'

const BIG_LINES = 3000
const BIG_BYTES = 1024 * 1024
const MANY_FILES = 100
const NO_COMMITS: never[] = []
const NO_COMMENTS: ReviewComment[] = []

interface Entry {
  stat: FileStat
  file?: DiffFile
  big: boolean
}

interface StepTarget {
  path: string
  hunkIndex: number | null
}

function resolveFocusPath(
  focusPath: string | undefined,
  entries: Entry[],
  root: string | undefined
): string | undefined {
  if (!focusPath) return undefined
  if (entries.some((e) => e.stat.path === focusPath)) return focusPath
  const slash = focusPath.replace(/\\/g, '/')
  if (entries.some((e) => e.stat.path === slash)) return slash
  if (root) {
    const base = root.replace(/\\/g, '/').replace(/\/+$/, '')
    const win = /^[a-z]:\//i.test(base)
    const prefix = (win ? base.toLowerCase() : base) + '/'
    const candidate = win ? slash.toLowerCase() : slash
    if (candidate.startsWith(prefix)) {
      const rel = slash.slice(prefix.length)
      if (entries.some((e) => e.stat.path === rel)) return rel
    }
  }
  return undefined
}

function toEntries(stats: FileStat[], files: DiffFile[]): Entry[] {
  const byPath = new Map(files.map((f) => [f.path, f]))
  const list: FileStat[] =
    stats.length > 0
      ? stats
      : files.map((f) => ({
          path: f.path,
          ...(f.oldPath ? { oldPath: f.oldPath } : {}),
          status: f.status,
          additions: f.additions,
          deletions: f.deletions,
          binary: f.binary,
          untracked: false
        }))
  return list.map((stat) => {
    const file = byPath.get(stat.path)
    const big = stat.additions + stat.deletions > BIG_LINES || (file?.patchBytes ?? 0) > BIG_BYTES
    return { stat, file, big }
  })
}

export function DiffPane({
  api,
  view,
  summary,
  focusPath,
  focusSeq,
  onClose,
  onCompareChanged,
  settings,
  onSettings,
  pr,
  branchPrefix = 'agy',
  hidden = false
}: {
  api: AgyApi
  view: SessionView
  summary: ChangesSummary | null
  focusPath?: string
  /** Changes on every request to focus a file, so asking for the same file again scrolls again. */
  focusSeq?: number
  onClose(): void
  /** The compare branch changed: the caller refreshes what else depends on it. */
  onCompareChanged?(): void
  settings: AppSettings['diff']
  onSettings(next: AppSettings['diff']): void
  /** The session's PR state (usePr); without it the PR / Commit buttons are not shown. */
  pr?: { state: PrState | null }
  /** Prefix of branch names the agent creates (settings.git.branchPrefix). */
  branchPrefix?: string
  hidden?: boolean
}): React.JSX.Element {
  const { t } = useI18n()
  const [scope, setScope] = useState<GitScope>('all')
  const [commit, setCommit] = useState<string | undefined>()
  const [compareVersion, setCompareVersion] = useState(0)

  // Choosing "Commits" without a commit yet still asks for 'all': the answer carries the list.
  const hideWs = settings.hideWhitespace
  const req: DiffRequest = useMemo(() => {
    const ws = hideWs ? { ignoreWhitespace: true } : {}
    return scope === 'commit' && commit
      ? { scope, commit, ...ws }
      : { scope: scope === 'commit' ? 'all' : scope, ...ws }
  }, [scope, commit, hideWs])
  // A value key: a poll that found nothing new must not refetch the whole patch, but anything
  // in the summary moving (HEAD after a commit, dirty, base / ahead) must, so it is all of it.
  const refreshKey = useMemo(
    () => JSON.stringify([summary, compareVersion]),
    [summary, compareVersion]
  )
  const { result, files, loading, error } = useGitDiff(api, view, req, refreshKey, !hidden)

  const entries = useMemo(
    () => (scope === 'commit' && !commit ? [] : toEntries(result?.files ?? [], files)),
    [result, files, scope, commit]
  )
  const many = entries.length > MANY_FILES

  // Pending comments, matched to the diff after every refresh.
  const sessionId = view.sessionId
  const [viewedFiles, toggleViewed] = useViewedFiles(sessionId)
  const viewedCount = useMemo(
    () => entries.reduce((n, e) => n + (viewedFiles.has(e.stat.path) ? 1 : 0), 0),
    [entries, viewedFiles]
  )
  const { comments, byPath, add, update, remove, reanchorAll } = useComments(sessionId)
  const lineActions = useMemo(
    () => ({ sessionId, add, update, remove }),
    [sessionId, add, update, remove]
  )
  const commentsReady = !!result && !(scope === 'commit' && !commit)
  // Comments whose file is not in this diff (committed, reverted, another scope) would be invisible.
  const orphans = useMemo(() => {
    if (!commentsReady) return NO_COMMENTS
    const paths = new Set(entries.map((e) => e.stat.path))
    const out = comments.filter((c) => !paths.has(c.path))
    return out.length > 0 ? out : NO_COMMENTS
  }, [commentsReady, comments, entries])
  useEffect(() => {
    if (commentsReady) reanchorAll(files)
  }, [commentsReady, files, reanchorAll])

  // A failed file action (copy, show, open) says so for a few seconds.
  const [notice, setNotice] = useState<MessageKey | null>(null)
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), 4000)
    return () => clearTimeout(timer)
  }, [notice])
  const fail = (m: MessageKey): void => setNotice(m)

  const repoRoot = result?.repo.kind === 'repo' ? result.repo.root : undefined
  const resolvedFocusPath = useMemo(
    () => resolveFocusPath(focusPath, entries, repoRoot),
    [focusPath, entries, repoRoot]
  )
  // Per-file choices; a file with none follows the defaults (large ones start closed).
  const [overrides, setOverridesState] = useState<Record<string, boolean>>(() =>
    getDiffOverrides(sessionId)
  )
  const setOverrides = useCallback(
    (
      update: Record<string, boolean> | ((prev: Record<string, boolean>) => Record<string, boolean>)
    ): void => {
      setOverridesState((prev) => {
        const next = typeof update === 'function' ? update(prev) : update
        setDiffOverrides(sessionId, next)
        return next
      })
    },
    [sessionId]
  )
  const isOpen = (e: Entry): boolean =>
    overrides[e.stat.path] ?? (e.stat.path === resolvedFocusPath || !(many || e.big))
  const setAll = (open: boolean): void =>
    setOverrides(Object.fromEntries(entries.map((e) => [e.stat.path, open])))

  const stepTargets = useMemo<StepTarget[]>(
    () =>
      entries.flatMap((e): StepTarget[] =>
        e.file && e.file.hunks.length > 0
          ? e.file.hunks.map((_, hunkIndex) => ({ path: e.stat.path, hunkIndex }))
          : [{ path: e.stat.path, hunkIndex: null }]
      ),
    [entries]
  )
  const [activeStep, setActiveStep] = useState<{
    sessionId: string
    path: string
    hunkIndex: number | null
    seq: number
  } | null>(null)
  const currentStep = activeStep?.sessionId === sessionId ? activeStep : null
  const currentStepRef = useRef(currentStep)
  useEffect(() => {
    currentStepRef.current = currentStep
  }, [currentStep])
  useEffect(() => {
    if (hidden || stepTargets.length === 0) return
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key !== 'j' && e.key !== 'k') return
      if (isEditableOrModal(e.target)) return
      e.preventDefault()
      const delta = e.key === 'j' ? 1 : -1
      const prev = currentStepRef.current
      const cur = prev
        ? stepTargets.findIndex((t) => t.path === prev.path && t.hunkIndex === prev.hunkIndex)
        : -1
      const nextIndex =
        cur === -1
          ? delta > 0
            ? 0
            : stepTargets.length - 1
          : (cur + delta + stepTargets.length) % stepTargets.length
      const next = stepTargets[nextIndex]
      const updated = {
        sessionId,
        path: next.path,
        hunkIndex: next.hunkIndex,
        seq: (prev?.seq ?? 0) + 1
      }
      currentStepRef.current = updated
      setOverrides((o) => (o[next.path] === true ? o : { ...o, [next.path]: true }))
      setActiveStep(updated)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [hidden, sessionId, setOverrides, stepTargets])

  // Bring the asked-for file into view (once per request, when its block exists).
  const listRef = useRef<HTMLDivElement>(null)
  const savedScrollTop = useRef(getDiffScroll(sessionId))
  useLayoutEffect(() => {
    if (!hidden && listRef.current) listRef.current.scrollTop = savedScrollTop.current
  }, [hidden, sessionId])
  const scrolled = useRef<string | null>(null)
  useEffect(() => {
    if (hidden || !resolvedFocusPath) return
    const token = `${focusSeq ?? 0}:${resolvedFocusPath}`
    if (scrolled.current === token) return
    const el = [...(listRef.current?.querySelectorAll<HTMLElement>('[data-path]') ?? [])].find(
      (n) => n.dataset.path === resolvedFocusPath
    )
    if (!el) return
    scrolled.current = token
    el.scrollIntoView?.({ block: 'start' })
  }, [hidden, resolvedFocusPath, focusSeq])
  useEffect(() => {
    if (hidden || !currentStep || !listRef.current) return
    const el =
      currentStep.hunkIndex !== null
        ? [...listRef.current.querySelectorAll<HTMLElement>('[data-hunk-key]')].find(
            (n) => n.dataset.hunkKey === `${currentStep.path}#${currentStep.hunkIndex}`
          )
        : [...listRef.current.querySelectorAll<HTMLElement>('[data-path]')].find(
            (n) => n.dataset.path === currentStep.path
          )
    el?.scrollIntoView?.({ block: 'nearest' })
  }, [hidden, currentStep])

  const base = result?.base ?? summary?.base
  const commits = result?.commits ?? NO_COMMITS
  const pickCompare = (branch: string | null): void => {
    api.gitSetCompare(view.sessionId, branch).then(
      () => {
        setCompareVersion((n) => n + 1)
        onCompareChanged?.()
      },
      () => {
        /* the previous base stays */
      }
    )
  }

  let body: React.ReactNode
  if (scope === 'commit' && !commit) body = <div className="diff-note">{t('pickCommit')}</div>
  else if (error && !result)
    body = (
      <div className="diff-note" role="alert">
        {t('diffError')}
      </div>
    )
  else if (!result) body = <div className="diff-note">{loading ? t('diffLoading') : ''}</div>
  else if (entries.length === 0) body = <div className="diff-note">{t('diffEmpty')}</div>
  else
    body = entries.map((e) => (
      <DiffFileBlock
        key={e.stat.path}
        api={api}
        sessionId={view.sessionId}
        root={result?.repo.kind === 'repo' ? result.repo.root : undefined}
        layout={settings.layout}
        wordHighlight={settings.wordHighlight}
        stat={e.stat}
        file={e.file}
        comments={byPath.get(e.stat.path)?.live ?? NO_COMMENTS}
        outdated={byPath.get(e.stat.path)?.outdated ?? NO_COMMENTS}
        actions={lineActions}
        big={e.big}
        active={currentStep?.path === e.stat.path}
        activeHunkIndex={
          currentStep?.path === e.stat.path && currentStep.hunkIndex !== null
            ? currentStep.hunkIndex
            : undefined
        }
        viewed={viewedFiles.has(e.stat.path)}
        onToggleViewed={() => toggleViewed(e.stat.path)}
        expanded={isOpen(e)}
        onFail={fail}
        onToggle={() => setOverrides((o) => ({ ...o, [e.stat.path]: !isOpen(e) }))}
      />
    ))

  return (
    <section
      className="diff-pane"
      hidden={hidden}
      role="region"
      aria-label={t('diffPane')}
      aria-busy={loading}
      onKeyDown={(e) => {
        // Ctrl+Enter anywhere in the pane sends the pending comments now.
        if (hidden || e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || e.defaultPrevented) return
        if (e.nativeEvent.isComposing || comments.length === 0) return
        e.preventDefault()
        requestSubmitComments(sessionId)
      }}
    >
      <DiffToolbar
        api={api}
        cwd={view.cwd}
        scope={scope}
        onScope={setScope}
        base={base}
        canToggle={entries.length > 0}
        onExpandAll={() => setAll(true)}
        onCollapseAll={() => setAll(false)}
        onComparePick={pickCompare}
        onClose={onClose}
        settings={settings}
        onSettings={onSettings}
        commits={commits}
        olderCommits={result?.olderCommits ?? 0}
        commit={commit}
        onCommit={setCommit}
        prActions={
          pr && summary?.repo.kind === 'repo' ? (
            <PrButton api={api} view={view} summary={summary} branchPrefix={branchPrefix} pr={pr} />
          ) : undefined
        }
      />
      {entries.length > 0 && (
        <div className="diff-count">
          <span>{t('diffFiles', { n: entries.length })}</span>
          <span className="diff-progress">
            {t('diffViewedProgress', { done: viewedCount, total: entries.length })}
          </span>
        </div>
      )}
      {error && result && (
        <div className="diff-note diff-stale" role="status">
          {t('diffStale')}
        </div>
      )}
      {notice && (
        <div className="diff-note diff-stale" role="status">
          {t(notice)}
        </div>
      )}
      <div
        className="diff-files"
        ref={listRef}
        onScroll={(e) => {
          savedScrollTop.current = e.currentTarget.scrollTop
          setDiffScroll(sessionId, e.currentTarget.scrollTop)
        }}
      >
        {orphans.length > 0 && (
          <section className="dp-orphans" aria-label={t('orphanComments')}>
            <div className="dp-orphans-title">{t('orphanComments')}</div>
            {orphans.map((c) => (
              <CommentCard key={c.id} comment={c} actions={lineActions} showPath />
            ))}
          </section>
        )}
        {body}
      </div>
    </section>
  )
}
