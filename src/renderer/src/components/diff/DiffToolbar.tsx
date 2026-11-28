import { useEffect, useId, useRef, useState } from 'react'
import type { AgyApi } from '../../../../shared/ipc-contract'
import type { BaseInfo, BranchList, CommitInfo, GitScope } from '../../../../shared/git-types'
import { useI18n, type MessageKey, type Translate } from '../../i18n'
import { Icon } from '../Icon'

const SCOPES: { value: GitScope; label: MessageKey }[] = [
  { value: 'all', label: 'scopeAll' },
  { value: 'uncommitted', label: 'scopeUncommitted' },
  { value: 'commit', label: 'scopeCommits' }
]

/** Click outside and Esc close a dropdown, arrows move between its options. */
function useDropdown(
  open: boolean,
  setOpen: (v: boolean) => void,
  anchor: React.RefObject<HTMLSpanElement | null>,
  button: React.RefObject<HTMLButtonElement | null>
): (e: React.KeyboardEvent) => void {
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      if (!anchor.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open, setOpen, anchor])
  return (e) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      setOpen(false)
      button.current?.focus()
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const opts = [...(anchor.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])]
      if (!opts.length) return
      e.preventDefault()
      const i = opts.indexOf(document.activeElement as HTMLElement)
      const n = opts.length
      opts[e.key === 'ArrowDown' ? (i + 1) % n : (i - 1 + n) % n].focus()
    }
  }
}

function ScopePicker({
  scope,
  onScope
}: {
  scope: GitScope
  onScope(s: GitScope): void
}): React.JSX.Element {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLSpanElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const onKeyDown = useDropdown(open, setOpen, anchor, button)
  const list = useId()
  const current = SCOPES.find((s) => s.value === scope) ?? SCOPES[0]
  useEffect(() => {
    if (open)
      anchor.current?.querySelector<HTMLElement>('[role="option"][aria-selected="true"]')?.focus()
  }, [open, anchor])
  return (
    <span className="menu-anchor" ref={anchor} onKeyDown={onKeyDown}>
      <button
        ref={button}
        type="button"
        className="pill"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? list : undefined}
        onClick={() => setOpen(!open)}
      >
        {t(current.label)}
        <Icon name="chevronDown" size={12} />
      </button>
      {open && (
        <div className="menu diff-menu" role="listbox" id={list} aria-label={t('diffScope')}>
          {SCOPES.map((s) => (
            <button
              key={s.value}
              type="button"
              role="option"
              aria-selected={s.value === scope}
              tabIndex={-1}
              className="menu-item"
              onClick={() => {
                onScope(s.value)
                setOpen(false)
                button.current?.focus()
              }}
            >
              {s.value === scope ? <Icon name="check" size={14} /> : <span />}
              <span>{t(s.label)}</span>
            </button>
          ))}
        </div>
      )}
    </span>
  )
}

/** "vs main · 3 ahead · 2 behind" (a side that is zero is left out). */
function baseLabel(base: BaseInfo | undefined, t: Translate): string {
  if (!base) return t('diffVs', { branch: 'HEAD' })
  return [
    t('diffVs', { branch: base.branch }),
    ...(base.ahead > 0 ? [t('diffAhead', { n: base.ahead })] : []),
    ...(base.behind > 0 ? [t('diffBehind', { n: base.behind })] : [])
  ].join(' · ')
}

function ComparePicker({
  api,
  cwd,
  base,
  onPick
}: {
  api: AgyApi
  cwd: string | undefined
  base: BaseInfo | undefined
  onPick(branch: string | null): void
}): React.JSX.Element {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLSpanElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const onKeyDown = useDropdown(open, setOpen, anchor, button)
  const list = useId()
  const [branches, setBranches] = useState<BranchList | null>(null)
  const [query, setQuery] = useState('')
  useEffect(() => {
    if (!open || !cwd) return
    let live = true
    api.gitBranches(cwd).then(
      (b) => live && setBranches(b),
      () => live && setBranches({ defaultBranch: null, local: [], remote: [] })
    )
    return () => {
      live = false
    }
  }, [open, api, cwd])

  const q = query.trim().toLowerCase()
  const match = (n: string): boolean => !q || n.toLowerCase().includes(q)
  const groups = branches
    ? [
        { id: 'local', label: t('compareLocal'), names: branches.local.filter(match) },
        { id: 'remote', label: t('compareRemote'), names: branches.remote.filter(match) }
      ].filter((g) => g.names.length > 0)
    : []

  return (
    <span className="menu-anchor" ref={anchor} onKeyDown={onKeyDown}>
      <button
        ref={button}
        type="button"
        className="pill"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? list : undefined}
        title={t('compareAgainst')}
        onClick={() => {
          if (!open) setQuery('')
          setOpen(!open)
        }}
      >
        <span className="diff-compare-text">{baseLabel(base, t)}</span>
        <Icon name="chevronDown" size={12} />
      </button>
      {open && (
        <div className="menu diff-menu diff-compare-menu">
          <input
            type="search"
            className="diff-search"
            aria-label={t('compareSearch')}
            placeholder={t('compareSearch')}
            value={query}
            autoFocus
            onChange={(e) => setQuery(e.target.value)}
          />
          <div role="listbox" id={list} aria-label={t('compareAgainst')}>
            {groups.map((g) => (
              <div key={g.id} role="group" aria-label={g.label}>
                <div className="menu-label">{g.label}</div>
                {g.names.map((n) => {
                  const isDefault = n === branches?.defaultBranch
                  return (
                    <button
                      key={n}
                      type="button"
                      role="option"
                      aria-selected={n === base?.branch}
                      tabIndex={-1}
                      className="menu-item"
                      onClick={() => {
                        // The default branch is what "no override" means.
                        onPick(isDefault ? null : n)
                        setOpen(false)
                        button.current?.focus()
                      }}
                    >
                      {n === base?.branch ? <Icon name="check" size={14} /> : <span />}
                      <span>{n}</span>
                      {isDefault && <span className="desc">{t('compareDefault')}</span>}
                    </button>
                  )
                })}
              </div>
            ))}
            {branches && groups.length === 0 && (
              <div className="diff-note">{t('compareNoMatch')}</div>
            )}
          </div>
        </div>
      )}
    </span>
  )
}

/** Scope and compare pickers, expand / collapse all, close; a slot is kept for the view menu. */
export function DiffToolbar({
  api,
  cwd,
  scope,
  onScope,
  base,
  canToggle,
  onExpandAll,
  onCollapseAll,
  onComparePick,
  onClose,
  commits,
  olderCommits,
  commit,
  onCommit
}: {
  api: AgyApi
  cwd: string | undefined
  scope: GitScope
  onScope(s: GitScope): void
  base: BaseInfo | undefined
  canToggle: boolean
  onExpandAll(): void
  onCollapseAll(): void
  onComparePick(branch: string | null): void
  onClose(): void
  commits: CommitInfo[]
  olderCommits: number
  commit: string | undefined
  onCommit(sha: string): void
}): React.JSX.Element {
  const { t } = useI18n()
  return (
    <div className="diff-toolbar">
      <div className="diff-toolbar-row">
        <ScopePicker scope={scope} onScope={onScope} />
        <ComparePicker api={api} cwd={cwd} base={base} onPick={onComparePick} />
        <span className="diff-toolbar-spacer" />
        {canToggle && (
          <>
            <button type="button" className="diff-link" onClick={onExpandAll}>
              {t('expandAll')}
            </button>
            <button type="button" className="diff-link" onClick={onCollapseAll}>
              {t('collapseAll')}
            </button>
          </>
        )}
        {/* later: the view settings menu and the PR / Commit buttons */}
        <span className="diff-toolbar-slot" />
        <button
          type="button"
          className="diff-close"
          aria-label={t('diffClose')}
          title={t('diffClose')}
          onClick={onClose}
        >
          <Icon name="x" size={15} />
        </button>
      </div>
      {base?.unknown && <div className="diff-note">{t('diffNoBase')}</div>}
      {scope === 'commit' && (
        <div className="diff-commits" role="listbox" aria-label={t('scopeCommits')}>
          {commits.length === 0 && <div className="diff-note">{t('noCommits')}</div>}
          {commits.map((c) => (
            <button
              key={c.sha}
              type="button"
              role="option"
              aria-selected={c.sha === commit}
              className="diff-commit"
              onClick={() => onCommit(c.sha)}
            >
              <span className="diff-sha">{c.sha.slice(0, 7)}</span>
              <span className="diff-subject">{c.subject}</span>
              <span className="diff-author">{c.author}</span>
            </button>
          ))}
          {olderCommits > 0 && (
            <div className="diff-note">{t('olderCommits', { n: olderCommits })}</div>
          )}
        </div>
      )}
    </div>
  )
}
