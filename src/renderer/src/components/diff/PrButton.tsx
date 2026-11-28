import { useEffect, useId, useRef, useState } from 'react'
import { commitPrompt, createPrPrompt, type ActionTarget } from '../../../../shared/agent-actions'
import type { ChangesSummary } from '../../../../shared/git-types'
import type { AgyApi } from '../../../../shared/ipc-contract'
import type { SessionView } from '../../../../shared/types'
import type { PrState } from '../../git-store'
import { useI18n, type MessageKey } from '../../i18n'
import { Icon } from '../Icon'

const GH_URL = 'https://cli.github.com'

function buildTarget(
  state: PrState,
  summary: ChangesSummary | null,
  cwd: string,
  branchPrefix: string
): ActionTarget {
  // A remote pick arrives as "origin/x"; the PR targets the branch itself (as openCompare does).
  const base = (summary?.base?.branch || 'main').replace(/^origin\//, '')
  return {
    owner: state.gh.github?.owner ?? null,
    repo: state.gh.github?.repo ?? null,
    branch: state.branch,
    base,
    cwd,
    baseOnOrigin: !!summary?.base?.ref.startsWith('origin/'),
    onBase: state.branch === base,
    branchPrefix
  }
}

function MenuItem({
  label,
  hint,
  disabled,
  onClick
}: {
  label: string
  hint?: string
  disabled?: boolean
  onClick(): void
}): React.JSX.Element {
  return (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      className="menu-item"
      disabled={disabled}
      onClick={onClick}
    >
      <span />
      <span>{label}</span>
      {hint && <span className="desc">{hint}</span>}
    </button>
  )
}

/**
 * Diff toolbar actions: Create PR (split button: draft, manual) or View PR once one is bound,
 * and Commit changes. Create PR and Commit send a message to the agent, which costs quota.
 */
export function PrButton({
  api,
  view,
  summary,
  branchPrefix,
  pr
}: {
  api: AgyApi
  view: SessionView
  summary: ChangesSummary | null
  branchPrefix: string
  pr: { state: PrState | null; error?: boolean; refresh?(): void }
}): React.JSX.Element {
  const { t } = useI18n()
  const state = pr.state
  const cwd = view.cwd ?? ''
  const [open, setOpen] = useState(false)
  // A note belongs to the state it was raised against: the next fetched state clears it.
  const [raised, setRaised] = useState<{ key: MessageKey; at: PrState | null } | null>(null)
  const note = raised && raised.at === state ? raised.key : null
  const setNote = (key: MessageKey | null): void => setRaised(key ? { key, at: state } : null)
  const [sending, setSending] = useState(false)
  const sendingRef = useRef(false)
  const anchor = useRef<HTMLSpanElement>(null)
  const chevron = useRef<HTMLButtonElement>(null)
  const menuId = useId()
  const noteId = useId()
  const commitHintId = useId()
  const quotaId = useId()

  useEffect(() => {
    if (!open) return
    anchor.current?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus()
    const onDown = (e: MouseEvent): void => {
      if (!anchor.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])
  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      setOpen(false)
      chevron.current?.focus()
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const opts = [
        ...(anchor.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? [])
      ]
      if (!opts.length) return
      e.preventDefault()
      const i = opts.indexOf(document.activeElement as HTMLElement)
      const n = opts.length
      opts[e.key === 'ArrowDown' ? (i + 1) % n : (i - 1 + n) % n].focus()
    }
  }

  const bound = state?.pr ?? null
  const ghNote: MessageKey | null =
    state && !state.gh.installed ? 'prNeedGh' : state && !state.gh.authed ? 'prNeedLogin' : null
  // One send at a time, and none while the agent is working (it would queue a second one).
  const busy = view.running || sending
  const createDisabled = !state || ghNote !== null || busy
  const send = (prompt: string): void => {
    setNote(null)
    setOpen(false)
    if (sendingRef.current || view.running) return
    sendingRef.current = true
    setSending(true)
    api
      .send(view.sessionId, prompt)
      .catch(() => {})
      .finally(() => {
        sendingRef.current = false
        setSending(false)
      })
  }
  const create = (draft: boolean): void => {
    if (state) send(createPrPrompt(buildTarget(state, summary, cwd, branchPrefix), { draft }))
  }
  const commit = (): void => {
    if (state) send(commitPrompt(buildTarget(state, summary, cwd, branchPrefix)))
  }
  const manual = (): void => {
    setOpen(false)
    setNote(null)
    api.openCompare(view.sessionId, cwd).then(
      (r) => setNote(r === 'not_pushed' ? 'prPushFirst' : r === 'no_remote' ? 'prNoRemote' : null),
      () => setNote('prOpenFailed')
    )
  }
  const loadFailed = pr.error && !state
  const shownNote = note ?? (loadFailed ? 'prStatusFailed' : ghNote)

  return (
    <>
      <span className="pr-group">
        {bound ? (
          <button
            type="button"
            className="pill pr-main"
            title={bound.url}
            onClick={() => void api.openExternal(bound.url)}
          >
            {t('prViewPr')}
            <span aria-hidden="true"> ↗</span>
          </button>
        ) : (
          <span className="menu-anchor pr-split" ref={anchor} onKeyDown={onKeyDown}>
            <button
              type="button"
              className="pill pr-main"
              disabled={createDisabled}
              aria-describedby={shownNote ? `${noteId} ${quotaId}` : quotaId}
              title={`${t('prCreate')} · ${t('prSendsMessage')}`}
              onClick={() => create(false)}
            >
              {t('prCreate')}
            </button>
            <button
              ref={chevron}
              type="button"
              className="pill pr-chevron"
              aria-haspopup="menu"
              aria-expanded={open}
              aria-controls={open ? menuId : undefined}
              aria-label={t('prMoreWays')}
              title={t('prMoreWays')}
              onClick={() => setOpen(!open)}
            >
              <Icon name="chevronDown" size={12} />
            </button>
            {open && (
              <div
                className="menu diff-menu pr-menu"
                role="menu"
                id={menuId}
                aria-label={t('prMoreWays')}
              >
                <MenuItem
                  label={t('prCreateDraft')}
                  hint={t('prSendsMessage')}
                  disabled={createDisabled}
                  onClick={() => create(true)}
                />
                <MenuItem label={t('prManual')} onClick={manual} />
              </div>
            )}
          </span>
        )}
        <button
          type="button"
          className="pill pr-commit"
          disabled={!state?.dirty || busy}
          aria-describedby={state && !state.dirty ? commitHintId : quotaId}
          title={
            state && !state.dirty
              ? t('commitNothing')
              : `${t('commitChanges')} · ${t('prSendsMessage')}`
          }
          onClick={commit}
        >
          {t('commitChanges')}
        </button>
        {state && !state.dirty && (
          <span id={commitHintId} className="sr-only">
            {t('commitNothing')}
          </span>
        )}
      </span>
      {(!bound || state?.dirty) && (
        <div className="pr-note pr-quota" id={quotaId}>
          {t('prQuotaCaption')}
        </div>
      )}
      {shownNote && (
        <div className="pr-note" id={noteId} role="status">
          {t(shownNote)}
          {shownNote === 'prStatusFailed' && pr.refresh && (
            <>
              {' '}
              <button type="button" className="diff-link" onClick={() => pr.refresh?.()}>
                {t('prRetry')}
              </button>
            </>
          )}
          {shownNote === 'prNeedGh' && (
            <>
              {' '}
              <button
                type="button"
                className="diff-link"
                onClick={() => void api.openExternal(GH_URL)}
              >
                {t('prInstallGh')}
              </button>
            </>
          )}
        </div>
      )}
    </>
  )
}
