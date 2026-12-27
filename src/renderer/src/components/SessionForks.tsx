import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react'
import type { AgyApi } from '../../../shared/ipc-contract'
import type { SessionInit, SessionSummary, SessionView } from '../../../shared/types'
import { Icon } from './Icon'
import { useI18n } from '../i18n'
import { useToast } from '../plugins/PluginProvider'

import { ForkContext, type Page, type PendingResend, type Point, type Picker } from './fork-context'
import './forks.css'

export function ForkProvider({
  api,
  view,
  rows,
  select,
  onOpen,
  onCreated,
  canForkNative = false,
  inRepo = false,
  children
}: {
  api: AgyApi
  view?: SessionView
  rows: SessionSummary[]
  select(row: SessionSummary): void
  onOpen(init: SessionInit, cwd: string): void
  onCreated(row: SessionSummary): void
  canForkNative?: boolean
  inRepo?: boolean
  children: ReactNode
}): React.JSX.Element {
  const [picker, open] = useState<Picker | null>(null)
  const [pendingResend, setPendingResend] = useState<PendingResend | null>(null)
  const [pending, mark] = useState(false)
  const [error, fail] = useState('')
  const id = view?.sessionId ?? ''
  if (pendingResend && pendingResend.sessionId !== id) setPendingResend(null)
  const byId = useMemo(() => new Map(rows.map((r) => [r.sessionId, r])), [rows])
  const childrenByParent = useMemo(() => {
    const map = new Map<string, SessionSummary[]>()
    for (const row of rows) {
      if (!row.fork) continue
      const list = map.get(row.fork.parent) ?? []
      list.push(row)
      map.set(row.fork.parent, list)
    }
    return map
  }, [rows])
  const childrenOf = useCallback(
    (parent: string, turn?: number): string[] =>
      (childrenByParent.get(parent) ?? [])
        .filter((r) => !turn || r.fork?.turn === turn)
        .map((r) => r.sessionId),
    [childrenByParent]
  )
  const zh = useI18n().lang === 'zh'
  const toast = useToast()
  const [destination, aim] = useState<{ id: string; turn?: number } | null>(null)
  const { points, userTurns, latestCompletedTurn } = useMemo(() => {
    const answers = new Map<string, Point>()
    const users = new Map<string, number>()
    let turn = 0,
      latest = 0,
      prompt = ''
    for (const item of view?.items ?? []) {
      if (item.type === 'user') {
        turn++
        prompt = item.text
        users.set(item.id, turn)
      }
      if (item.type === 'agent' && turn) {
        answers.set(item.id, { turn, prompt })
        if (turn > latest) latest = turn
      }
    }
    return {
      points: answers,
      userTurns: users,
      latestCompletedTurn: latest > 0 && latest === turn ? latest : 0
    }
  }, [view?.items])

  const viewTitle = view?.title
  const title = useCallback(
    (key: string): string =>
      byId.get(key)?.title || (key === id ? viewTitle : undefined) || key.slice(0, 8),
    [byId, id, viewTitle]
  )
  const jump = useCallback(
    (key: string, turn?: number): void => {
      const row = byId.get(key)
      if (!row) {
        toast({
          text: zh
            ? '找不到原会话，当前分支仍可继续使用。'
            : 'The original session is unavailable. You can still use this branch.'
        })
        return
      }
      open(null)
      aim({ id: key, turn })
      select(row)
    },
    [byId, toast, zh, select]
  )
  useEffect(() => {
    const target = destination
    if (!target || target.id !== id || view?.loading) return
    const frame = requestAnimationFrame(() => {
      aim(null)
      if (target.turn) {
        const anchor = document.querySelector<HTMLButtonElement>(
          '[data-fork-at="' + target.turn + '"]'
        )
        anchor?.scrollIntoView({ block: 'center', behavior: 'instant' })
        anchor?.focus({ preventScroll: true })
      } else {
        document
          .querySelector<HTMLTextAreaElement>('.composer textarea')
          ?.focus({ preventScroll: true })
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [id, view?.loading, destination])

  const nextBranchName = useCallback((): string => {
    const source = title(id)
    const siblings = childrenOf(id)
    let n = siblings.length + 1
    const prefix = Array.from(source).slice(0, 30).join('') + (zh ? ' · 分支 ' : ' · Fork ')
    while (siblings.some((k) => title(k) === prefix + n)) n++
    return prefix + n
  }, [title, id, childrenOf, zh])

  const viewRunning = !!view?.running
  const viewFork = view?.fork
  const viewForkShortened = !!view?.forkShortened
  const viewCwd = view?.cwd
  const viewAdditionalDirectories = view?.additionalDirectories
  const activeResend = pendingResend?.sessionId === id ? pendingResend : null
  const returning = destination?.id === id && !!destination.turn
  const origin = viewFork ?? byId.get(id)?.fork
  const worktree = byId.get(id)?.worktree === 'ready'

  const info = useMemo<Page>(
    () => ({
      id,
      points,
      userTurns,
      latestCompletedTurn,
      canForkNative,
      inRepo,
      running: viewRunning,
      pendingResend: activeResend,
      title,
      jump,
      childrenOf,
      rows: byId,
      origin,
      worktree,
      shortened: viewForkShortened,
      returning,
      open(next) {
        fail('')
        open(next)
      },
      startEditForkResend(turn, text) {
        if (!id) return
        setPendingResend({ sessionId: id, turn, baseTurn: Math.max(0, turn - 1) })
        window.dispatchEvent(
          new CustomEvent('agy:prefill-composer', { detail: { sessionId: id, text } })
        )
      },
      cancelEditForkResend() {
        setPendingResend(null)
      },
      async executeEditForkResend(text, files) {
        const req = activeResend
        if (!req || req.sessionId !== id) return
        if (req.baseTurn >= 1) {
          const name = nextBranchName()
          const { init, cwd } = await api.forkSession(id, req.baseTurn, name, { mode: 'excerpt' })
          onCreated({
            sessionId: init.sessionId,
            title: name,
            cwd,
            worktree: viewCwd && cwd !== viewCwd ? 'ready' : undefined,
            fork: { parent: id, turn: req.baseTurn },
            source: 'app'
          })
          setPendingResend(null)
          onOpen(init, cwd)
          await (files.length
            ? api.send(init.sessionId, text, files)
            : api.send(init.sessionId, text))
          return
        }
        if (!viewCwd) throw Error('FORK_SESSION')
        const init = viewAdditionalDirectories?.length
          ? await api.newSession(viewCwd, undefined, viewAdditionalDirectories)
          : await api.newSession(viewCwd)
        setPendingResend(null)
        onOpen(init, viewCwd)
        await (files.length
          ? api.send(init.sessionId, text, files)
          : api.send(init.sessionId, text))
      }
    }),
    [
      id,
      points,
      userTurns,
      latestCompletedTurn,
      canForkNative,
      inRepo,
      viewRunning,
      activeResend,
      title,
      jump,
      childrenOf,
      byId,
      origin,
      worktree,
      viewForkShortened,
      returning,
      nextBranchName,
      api,
      onCreated,
      onOpen,
      viewCwd,
      viewAdditionalDirectories
    ]
  )
  async function create(name: string, worktree = false): Promise<void> {
    if (!picker || pending) return
    const turn = picker.point.turn
    mark(true)
    fail('')
    try {
      const result = worktree
        ? await api.forkSession(id, turn, name, { worktree: true })
        : await api.forkSession(id, turn, name)
      const { init, cwd, mode } = result
      onCreated({
        sessionId: init.sessionId,
        title: name,
        cwd,
        worktree: view?.cwd && cwd !== view.cwd ? 'ready' : undefined,
        fork: { parent: id, turn, ...(mode === 'native' ? { mode: 'native' } : {}) },
        source: 'app'
      })
      open(null)
      aim({ id: init.sessionId })
      onOpen(init, cwd)
    } catch (e) {
      const reason = String(e)
      fail(
        reason.includes('FORK_TURN')
          ? zh
            ? '这轮对话尚未完成，请选择已完成的回复。'
            : 'Select a completed reply.'
          : reason.includes('FORK_SIZE')
            ? zh
              ? '对话过长，请选择更早的回复。'
              : 'This history is too large. Choose an earlier reply.'
            : reason.includes('FORK_WORKTREE')
              ? zh
                ? '工作树不可用，请检查当前 Git 分支。'
                : 'Check that the worktree has an active branch.'
              : zh
                ? '未能创建分支，请检查会话和项目目录后重试。'
                : 'Could not create the branch. Check the session and project folder and try again.'
      )
    } finally {
      mark(false)
    }
  }
  const canFork =
    !!id &&
    !view?.loading &&
    !view?.exited &&
    !view?.worktreeGone &&
    byId.get(id)?.worktree !== 'removed'
  return (
    <ForkContext.Provider value={canFork ? info : null}>
      {children}
      {picker && (
        <ForkDialog
          page={info}
          picker={picker}
          pending={pending}
          error={error}
          close={() => {
            if (!pending) open(null)
          }}
          create={(name, wt) => void create(name, wt)}
        />
      )}
    </ForkContext.Provider>
  )
}
export function ForkActions({ itemId }: { itemId: string }): React.JSX.Element | null {
  const zh = useI18n().lang === 'zh'
  const page = useContext(ForkContext)
  const point = page?.points.get(itemId)
  if (!page || !point) return null
  const count = page.childrenOf(page.id, point.turn).length
  return (
    <>
      <button
        type="button"
        className="msg-action"
        aria-haspopup="dialog"
        data-fork-at={point.turn}
        onClick={() => page.open({ kind: 'create', point })}
      >
        <Icon name="branch" size={14} />
        <span>{zh ? '从这里分叉' : 'Fork from here'}</span>
      </button>
      {count > 0 && (
        <button
          type="button"
          className="msg-action"
          aria-haspopup="dialog"
          data-branches={point.turn}
          onClick={() => page.open({ kind: 'list', point })}
        >
          <span>{zh ? count + ' 个分支' : count + (count === 1 ? ' branch' : ' branches')}</span>
          <Icon name="chevronRight" size={13} />
        </button>
      )}
    </>
  )
}

export function Origin({ itemId }: { itemId: string }): React.JSX.Element | null {
  const zh = useI18n().lang === 'zh'
  const page = useContext(ForkContext)
  const link = page?.origin
  if (!page || !link || link.turn !== page.points.get(itemId)?.turn) return null
  const name = page.title(link.parent)
  return (
    <>
      <div className="fork-origin">
        <button
          type="button"
          className="msg-action"
          title={zh ? '返回「' + name + '」的分叉处' : 'Return to ' + name}
          onClick={() => page.jump(link.parent, link.turn)}
        >
          <Icon name="branch" size={14} />
          <span>{zh ? '分叉自' : 'Forked from'}</span>
          <span className="fork-name">{name}</span>
          <span>{zh ? '· 第 ' + link.turn + ' 轮' : '· Turn ' + link.turn}</span>
          <Icon name="external" size={13} />
        </button>
      </div>
      {page.shortened && (
        <p className="fork-shortened">
          {zh
            ? '对话较长，模型将收到最近的对话摘录。'
            : 'Only the latest excerpt is sent to the model for this long history.'}
        </p>
      )}
    </>
  )
}

function ForkDialog({
  page,
  picker,
  close,
  pending,
  error,
  create
}: {
  page: Page
  picker: Picker
  pending: boolean
  error: string
  close(): void
  create(name: string, worktree?: boolean): void
}): React.JSX.Element {
  const { id, title, childrenOf } = page
  const { turn, prompt } = picker.point
  const { t, lang } = useI18n()
  const zh = lang === 'zh'
  const createMode = picker.kind === 'create'
  const isNative =
    createMode && page.canForkNative && !page.running && turn === page.latestCompletedTurn
  const [createWorktree, setCreateWorktree] = useState(false)
  const node = useRef<HTMLDialogElement>(null)
  const source = title(id)
  const after = Math.max(turn, ...Array.from(page.points.values(), (p) => p.turn)) - turn
  const siblings = childrenOf(id)
  const [name, edit] = useState(() => {
    let n = siblings.length + 1
    const prefix = Array.from(source).slice(0, 30).join('') + (zh ? ' · 分支 ' : ' · Fork ')
    while (siblings.some((k) => title(k) === prefix + n)) n++
    return prefix + n
  })
  const duplicate = [id, ...siblings].some((key) => title(key) === name.trim())
  const question = prompt.trim().split('\n').filter(Boolean).at(-1)
  const turnLabel = (n: number): string => (zh ? '第 ' + n + ' 轮' : 'Turn ' + n)
  useLayoutEffect(() => {
    const dialog = node.current!
    dialog.showModal()
    dialog.querySelector('input')?.select()
    return () => dialog.close()
  }, [])
  const seen = new Set<string>([id])
  function branchList(parent: string, depth: number): ReactNode {
    return childrenOf(parent, depth === 0 ? turn : undefined).map((key) => {
      if (seen.has(key)) return null
      seen.add(key)
      const row = page.rows.get(key)!
      const link = row.fork!
      const archived = row.archivedAt
      return (
        <li key={key}>
          <button
            type="button"
            className="menu-item"
            onClick={() => page.jump(key)}
            title={title(key)}
          >
            <Icon name="branch" size={14} />
            <span className="fork-name">{title(key)}</span>
            <span className="desc">
              {turnLabel(link.turn)}
              {archived ? (zh ? ' · 已归档' : ' · Archived') : ''}
            </span>
          </button>
          {childrenOf(key).length > 0 && <ul>{branchList(key, depth + 1)}</ul>}
        </li>
      )
    })
  }
  return (
    <dialog
      ref={node}
      className="ux-palette fork-dialog"
      aria-labelledby="fork-heading"
      aria-describedby={createMode ? 'fork-scope' : undefined}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.nativeEvent.isComposing && e.key === 'Enter') e.preventDefault()
      }}
    >
      <header>
        <strong id="fork-heading">
          {createMode
            ? zh
              ? '创建会话分支'
              : 'Fork conversation'
            : zh
              ? '会话分支'
              : 'Conversation branches'}
        </strong>
        <button
          type="button"
          className="icon-button"
          aria-label={zh ? '关闭' : 'Close'}
          disabled={pending}
          onClick={close}
        >
          <Icon name="x" />
        </button>
      </header>
      <div className="fork-point">
        <span>{turnLabel(turn)}</span>
        <span className="fork-name" title={question}>
          {question || source}
        </span>
      </div>
      {createMode ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (name.trim() && !duplicate) create(name.trim(), isNative && createWorktree)
          }}
        >
          <p className="fork-mode-note">
            {isNative ? t('forkNativeDesc') : t('forkExcerptDesc', { turn })}
          </p>
          <label>
            {zh ? '分支名称' : 'Branch name'}
            <input
              disabled={pending}
              autoFocus
              value={name}
              onChange={(e) => edit(e.target.value)}
              maxLength={80}
              required
              autoComplete="off"
              aria-invalid={duplicate || undefined}
              aria-describedby={duplicate ? 'fork-error' : undefined}
            />
          </label>
          {isNative && page.inRepo && !page.worktree && (
            <label className="fork-worktree-check">
              <input
                type="checkbox"
                checked={createWorktree}
                disabled={pending}
                onChange={(e) => setCreateWorktree(e.target.checked)}
              />
              <span>{t('forkCreateWorktree')}</span>
            </label>
          )}
          {duplicate && (
            <div id="fork-error" role="alert">
              {zh ? '请换一个名称，方便区分会话。' : 'Choose a different name.'}
            </div>
          )}
          <p id="fork-scope">
            {zh
              ? '保留前 ' +
                turn +
                ' 轮对话，包含这条回复。' +
                (after ? '后续 ' + after + ' 轮只留在原会话。' : '原会话保持不变。')
              : 'Includes this reply and all earlier messages. ' +
                (after
                  ? after === 1
                    ? 'One later turn stays in the original.'
                    : after + ' later turns stay in the original.'
                  : 'The original stays unchanged.')}
            <br />
            {page.worktree || (isNative && page.inRepo && createWorktree)
              ? zh
                ? '将从当前 Git 分支新建工作树，未提交的改动保留在原工作树。'
                : 'A new worktree starts from the current branch. Uncommitted edits stay in the original worktree.'
              : zh
                ? '两个会话共用项目文件，分叉不会回退文件。'
                : 'Both conversations share files. No files will be restored.'}
          </p>
          {error && <div role="alert">{error}</div>}
          <div className="card-actions">
            <button type="button" className="btn" disabled={pending} onClick={close}>
              {zh ? '取消' : 'Cancel'}
            </button>
            <button
              type="submit"
              className="btn primary"
              disabled={pending || !name.trim() || duplicate}
            >
              {pending ? (zh ? '正在创建…' : 'Creating…') : zh ? '创建并切换' : 'Create and open'}
            </button>
          </div>
        </form>
      ) : (
        <ul className="fork-list">{branchList(id, 0)}</ul>
      )}
    </dialog>
  )
}
