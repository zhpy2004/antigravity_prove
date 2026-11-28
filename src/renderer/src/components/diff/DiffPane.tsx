import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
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
import { CommentCard } from './CommentBox'
import { DiffFileBlock } from './DiffFileBlock'
import { DiffToolbar } from './DiffToolbar'
import { PrButton } from './PrButton'
import { CHAT_MIN, PANE_MIN, clampPaneWidth } from './pane-width'

const KEY_STEP = 16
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
  branchPrefix = 'agy'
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
  // A cheap value key: a poll that found nothing new must not refetch the whole patch.
  const refreshKey = useMemo(
    () =>
      JSON.stringify([
        summary?.files,
        summary?.additions,
        summary?.deletions,
        summary?.base?.mergeBase,
        summary?.stamp,
        compareVersion
      ]),
    [summary, compareVersion]
  )
  const { result, files, loading, error } = useGitDiff(api, view, req, refreshKey)

  const entries = useMemo(
    () => (scope === 'commit' && !commit ? [] : toEntries(result?.files ?? [], files)),
    [result, files, scope, commit]
  )
  const many = entries.length > MANY_FILES

  // Pending comments, matched to the diff after every refresh.
  const sessionId = view.sessionId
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

  // Per-file choices; a file with none follows the defaults (large ones start closed).
  const [overrides, setOverrides] = useState<Record<string, boolean>>({})
  const isOpen = (e: Entry): boolean =>
    overrides[e.stat.path] ?? (e.stat.path === focusPath || !(many || e.big))
  const setAll = (open: boolean): void =>
    setOverrides(Object.fromEntries(entries.map((e) => [e.stat.path, open])))

  // Bring the asked-for file into view (once per request, when its block exists).
  const listRef = useRef<HTMLDivElement>(null)
  const scrolled = useRef<string | null>(null)
  const hasFocus = !!focusPath && entries.some((e) => e.stat.path === focusPath)
  useEffect(() => {
    if (!focusPath || !hasFocus) return
    const token = `${focusSeq ?? 0}:${focusPath}`
    if (scrolled.current === token) return
    const el = [...(listRef.current?.querySelectorAll<HTMLElement>('[data-path]') ?? [])].find(
      (n) => n.dataset.path === focusPath
    )
    if (!el) return
    scrolled.current = token
    el.scrollIntoView?.({ block: 'start' })
  }, [focusPath, focusSeq, hasFocus])

  // Width: dragged locally, written to settings once when the drag ends.
  const paneRef = useRef<HTMLElement>(null)
  const [drag, setDrag] = useState<{ w: number; active: boolean } | null>(null)
  const dragStart = useRef<{ x: number; w: number; max: number; last: number } | null>(null)
  if (drag && !drag.active && settings.paneWidth === drag.w) setDrag(null)
  const maxWidth = (): number => {
    const parent = paneRef.current?.parentElement
    if (!parent) return Infinity
    let others = 0
    for (const c of parent.children)
      if (c !== paneRef.current && !c.classList.contains('main'))
        others += (c as HTMLElement).offsetWidth
    return parent.clientWidth - others - CHAT_MIN
  }
  // What the window leaves for the pane; re-measured when it resizes.
  const [room, setRoom] = useState(Infinity)
  useLayoutEffect(() => {
    const measure = (): void => setRoom(maxWidth())
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [])
  const width = clampPaneWidth(drag?.w ?? settings.paneWidth, room)
  // An unmount in the middle of a drag must not leave the cursor lock on the page.
  useEffect(() => () => document.body.classList.remove('resizing'), [])
  const save = (w: number): void => {
    if (w !== settings.paneWidth) onSettings({ ...settings, paneWidth: w })
  }
  const onSeparatorKey = (e: React.KeyboardEvent): void => {
    const step = e.shiftKey ? KEY_STEP * 3 : KEY_STEP
    // The pane grows to the left.
    if (e.key === 'ArrowLeft') save(clampPaneWidth(width + step, maxWidth()))
    else if (e.key === 'ArrowRight') save(clampPaneWidth(width - step, maxWidth()))
    else return
    e.preventDefault()
  }
  const endDrag = (e: React.PointerEvent<HTMLDivElement>): void => {
    const s = dragStart.current
    if (!s) return
    dragStart.current = null
    e.currentTarget.releasePointerCapture?.(e.pointerId)
    document.body.classList.remove('resizing')
    const w = s.last
    setDrag({ w, active: false })
    save(w)
  }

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
        expanded={isOpen(e)}
        onFail={fail}
        onToggle={() => setOverrides((o) => ({ ...o, [e.stat.path]: !isOpen(e) }))}
      />
    ))

  return (
    <section
      className="diff-pane"
      ref={paneRef}
      role="region"
      aria-label={t('diffPane')}
      aria-busy={loading}
      style={{ width }}
      onKeyDown={(e) => {
        // Ctrl+Enter anywhere in the pane sends the pending comments now.
        if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || e.defaultPrevented) return
        if (e.nativeEvent.isComposing || comments.length === 0) return
        e.preventDefault()
        requestSubmitComments(sessionId)
      }}
    >
      <div
        className="diff-resize"
        role="separator"
        aria-label={t('resizeDiff')}
        aria-orientation="vertical"
        aria-valuenow={width}
        aria-valuemin={PANE_MIN}
        tabIndex={0}
        onKeyDown={onSeparatorKey}
        onPointerDown={(e) => {
          dragStart.current = { x: e.clientX, w: width, max: maxWidth(), last: width }
          e.currentTarget.setPointerCapture?.(e.pointerId)
          document.body.classList.add('resizing')
          setDrag({ w: width, active: true })
        }}
        onPointerMove={(e) => {
          const s = dragStart.current
          if (!s) return
          s.last = clampPaneWidth(s.w + s.x - e.clientX, s.max)
          setDrag({ w: s.last, active: true })
        }}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
      />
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
        <div className="diff-count">{t('diffFiles', { n: entries.length })}</div>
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
      <div className="diff-files" ref={listRef}>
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
