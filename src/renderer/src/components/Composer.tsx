import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ForkContext } from './fork-context'
import type { AccountQuotaRefreshState, AgyApi } from '../../../shared/ipc-contract'
import type { QueuedPrompt, SessionView } from '../../../shared/types'
import { Icon } from './Icon'
import { PillMenu } from './PillMenu'
import { MoreOptionsMenu } from './MoreOptionsMenu'
import { useFullAccessGuard, withDanger } from './use-full-access-guard'
import { Pet } from './Pet'
import type { PetCoat } from '../pet'
import { usePetMood } from '../use-pet-mood'
import { QueueList } from './QueueList'
import { QuotaRing, QuotaBanner } from './QuotaHint'
import { SlashMenu } from './SlashMenu'
import { useSlash, useDesktopCommands, expandSkillCommand } from '../slash'
import { useAttachments } from '../attachments'
import { audioMimeForName } from '../../../shared/attachments'
import { AttachmentChips } from './AttachmentTray'
import { DropVeil } from './FileDrop'
import { useFileDrop } from '../file-drop'
import { MentionMenu } from './MentionMenu'
import { mentionPath, useMention } from '../mention'
import type { AgyCliResult } from '../../../shared/agy-cli-data'
import { useI18n } from '../i18n'
import { getComments, removeComments, requestOpenDiff, useComments } from '../comments-store'
import { withComments } from '../../../shared/review-comments'
import { withBlocks } from '../../../shared/prompt-blocks'
import { SlotBoundary, usePlugins, useToast } from '../plugins/PluginProvider'
import {
  dropReferences,
  getReferences,
  referenceChars,
  removeReference,
  useReferences
} from '../plugins/references-store'
import type { McpMount } from '../../../shared/managed-mcp'
import { mcpError } from '../mcp-error'
import { useSessionFeatures } from '../plugins/use-session-features'
import { readDraft, writeDraft } from '../drafts'
import {
  dropReplies,
  getReplies,
  removeReply,
  REPLY_ADDED_EVENT,
  updateReply,
  useReplies
} from '../replies-store'
import { withReplies } from '../../../shared/reply-blocks'
import { ReplyBox, type Anchor } from './ReplyBox'
import { WorkspaceScopeMenu } from './WorkspaceScopeMenu'
import { appendUniqueDir } from './workspace-scope'

type OpenMenu =
  null | { which: 'mode' } | { which: 'model'; focus: 'model' | 'thought' } | { which: 'more' }

/** Grow the textarea with its content, up to the CSS max-height. */
function useAutosize(ref: React.RefObject<HTMLTextAreaElement | null>, value: string): void {
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    if (el.scrollHeight) el.style.height = `${el.scrollHeight}px`
  }, [ref, value])
}

export function Composer({
  view,
  sessionId,
  api,
  queue,
  blockedReason,
  worktreeCleaned = false,
  usage,
  quotaRefreshState,
  onRefreshQuota,
  imagesAllowed = true,
  audioAllowed = false,
  canLoadSession = true,
  onOpenUsage,
  pet
}: {
  view: SessionView
  sessionId: string
  api: AgyApi
  queue: QueuedPrompt[]
  /** Set when nothing can be sent (e.g. agy is logged out); shown as the send tooltip. */
  blockedReason?: string
  /** The session's worktree is gone: nothing can run there, so the input is disabled. */
  worktreeCleaned?: boolean
  /** Latest agy /usage result, for the quota figure and the 0% banner. */
  usage?: AgyCliResult
  quotaRefreshState?: AccountQuotaRefreshState
  onRefreshQuota?: (force?: boolean) => void
  /** agy's promptCapabilities.image: false refuses pasted / dropped images. */
  imagesAllowed?: boolean
  /** agy's promptCapabilities.audio: false degrades audio files to file links. */
  audioAllowed?: boolean
  canLoadSession?: boolean
  /** The quota popover's "View all": open the usage page in settings. */
  onOpenUsage?: () => void
  /** The desk pet above the input (Settings › General › Appearance). */
  pet?: { enabled: boolean; coat: PetCoat }
}): React.JSX.Element {
  // Unsent text is kept per session, so switching sessions (or restarting) doesn't lose it.
  const [text, setText] = useState(() => readDraft(sessionId))
  const { t, optionName, lang } = useI18n()
  const fork = useContext(ForkContext)
  const pendingResend = fork?.pendingResend?.sessionId === sessionId ? fork.pendingResend : null
  const commands = useDesktopCommands(api, sessionId, text, view.commands, lang === 'zh')
  const slash = useSlash(text, commands)
  const att = useAttachments(api, imagesAllowed, sessionId, audioAllowed)
  const mention = useMention(api, view.cwd, text)
  const pickMention = (i: number): void => {
    const r = mention.pick(i)
    if (!r) return
    setText(r.text)
    att.add(r.attachment)
  }
  useEffect(() => writeDraft(sessionId, text), [sessionId, text])
  // "Attach to chat" in the diff pane: the same "@path " text and file attachment as picking an @ match.
  const { add: addAttachment } = att
  useEffect(() => {
    const onReference = (event: Event): void => {
      const d = (
        event as CustomEvent<{
          sessionId: string
          text: string
          attachment?: Parameters<typeof addAttachment>[0]
        }>
      ).detail
      if (!d || d.sessionId !== sessionId) return
      if (d.attachment) addAttachment(d.attachment)
      setText((cur) => (cur ? cur + '\n' : '') + d.text + '\n')
    }
    window.addEventListener('agy:dev-reference', onReference)
    return () => window.removeEventListener('agy:dev-reference', onReference)
  }, [sessionId, addAttachment])
  const cwd = view.cwd
  useEffect(() => {
    const onAttach = (e: Event): void => {
      const d = (e as CustomEvent<{ sessionId: string; path: string }>).detail
      if (!d || d.sessionId !== sessionId) return
      const rel = mentionPath(cwd, d.path)
      const name = d.path.slice(Math.max(d.path.lastIndexOf('/'), d.path.lastIndexOf('\\')) + 1)
      setText((cur) => `${cur}${cur === '' || /\s$/.test(cur) ? '' : ' '}@${rel} `)
      addAttachment({ kind: 'file', path: d.path, name })
    }
    window.addEventListener('agy:attach-path', onAttach)
    return () => window.removeEventListener('agy:attach-path', onAttach)
  }, [sessionId, cwd, addAttachment])
  useEffect(() => {
    const onPrefill = (e: Event): void => {
      const d = (e as CustomEvent<{ sessionId: string; text: string }>).detail
      if (!d || d.sessionId !== sessionId) return
      setText(d.text)
      inputRef.current?.focus()
    }
    window.addEventListener('agy:prefill-composer', onPrefill)
    return () => window.removeEventListener('agy:prefill-composer', onPrefill)
  }, [sessionId])
  const [error, setError] = useState<string | null>(null)
  const [menu, setMenu] = useState<OpenMenu>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  // Files dragged over the chat and this box (the main area) show a veil and are attached when dropped.
  const dropZone = useFileDrop(
    () => boxRef.current?.closest<HTMLElement>('.main') ?? boxRef.current,
    (files) => void att.addDropped(files)
  )
  useAutosize(inputRef, text)

  const opt = (id: string): SessionView['configOptions'][number] | undefined =>
    view.configOptions.find((o) => o.id === id)
  const mode = opt('mode')
  const model = opt('model')
  const thought = opt('thought_level')
  const nameOf = (o: typeof mode): string | undefined =>
    o && optionName(o.id, o.currentValue, o.options.find((x) => x.value === o.currentValue)?.name)
  const localized = (o: NonNullable<typeof mode>): NonNullable<typeof mode>['options'] =>
    o.options.map((x) => ({ ...x, name: optionName(o.id, x.value, x.name) }))
  const { guard, dialog: fullAccessDialog } = useFullAccessGuard()
  const setConfig =
    (id: string) =>
    (value: string): void =>
      void api.setConfig(sessionId, id, value)

  // Ctrl+Shift+M / I / E open the mode menu, the model menu, and its thinking section.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!e.ctrlKey || !e.shiftKey || e.altKey || e.metaKey) return
      const k = e.key.toLowerCase()
      const next: OpenMenu =
        k === 'm'
          ? { which: 'mode' }
          : k === 'i'
            ? { which: 'model', focus: 'model' }
            : k === 'e'
              ? { which: 'model', focus: 'thought' }
              : null
      if (!next) return
      e.preventDefault()
      setMenu(next)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Esc interrupts from anywhere in the window (e.g. focus is on an ask card's radio button).
  const running = view.running
  useEffect(() => {
    if (!running) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      e.preventDefault()
      void api.cancel(sessionId)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [running, api, sessionId])

  // Plugins: banners above the input, text references sent in front of the message, and the
  // per-session switches in the mode menu.
  const { enabled: plugins, hostFor } = usePlugins()
  const toast = useToast()
  const refs = useReferences(sessionId)
  // Replies to selected agent text, as cards; one may be open in the reply box for editing.
  const replies = useReplies(sessionId)
  const [editing, setEditing] = useState<{ id: string; anchor: Anchor } | null>(null)
  useEffect(() => {
    const onAdded = (e: Event): void => {
      if ((e as CustomEvent<{ sessionId: string }>).detail?.sessionId === sessionId)
        inputRef.current?.focus()
    }
    window.addEventListener(REPLY_ADDED_EVENT, onAdded)
    return () => window.removeEventListener(REPLY_ADDED_EVENT, onAdded)
  }, [sessionId])
  const skills = useSessionFeatures(api, sessionId)
  const [mountList, setMountList] = useState<{
    menu: OpenMenu
    sessionId: string
    items: McpMount[]
  }>()
  const mounts =
    mountList?.menu === menu && mountList.sessionId === sessionId && !view.applying
      ? mountList.items
      : []
  useEffect(() => {
    if (menu?.which !== 'mode' || view.applying) return
    let live = true
    api.sessionMcp(sessionId).then(
      (list) => {
        if (live) setMountList({ menu, sessionId, items: list })
      },
      (e: unknown) => {
        if (live) setError(mcpError(e, t))
      }
    )
    return () => {
      live = false
    }
  }, [api, sessionId, menu, view.applying, t])
  const toggleMcp = (id: string): void => {
    const mount = mounts.find((x) => x.id === id)
    if (!mount) return
    void api.setSessionMcp(sessionId, id, !mount.on).then(
      (result) => {
        if (result === 'deferred') toast({ text: t('featureDeferred') })
      },
      (e: unknown) => setError(mcpError(e, t))
    )
  }
  const toggleFeature = (key: string): void => {
    const f = skills.features.find((x) => x.key === key)
    if (!f) return
    api.setSessionFeature(sessionId, key, !f.on).then(
      (r) => {
        if (r === 'deferred') toast({ text: t('featureDeferred') })
        skills.refresh()
      },
      (e: unknown) => {
        setError(
          /\bMCP_[A-Z_]+\b/.test(String(e))
            ? mcpError(e, t)
            : e instanceof Error
              ? e.message
              : String(e)
        )
        skills.refresh()
      }
    )
  }

  // Comments written in the diff pane go out with the next message; they are cleared once it is accepted.
  const pending = useComments(sessionId)
  const sending = useRef(new Set<string>())
  // The same ids as `sending`, for rendering: comments already on their way don't count as sendable.
  const [inflight, setInflight] = useState<ReadonlySet<string>>(new Set())
  const track = (ids: string[], on: boolean): void => {
    for (const id of ids) on ? sending.current.add(id) : sending.current.delete(id)
    setInflight(new Set(sending.current))
  }
  const connecting = view.connecting === true
  const submit = (): void => {
    const sent = text
    const files = att.items
    // Read the store now: a comment saved a moment ago (Ctrl+Enter in its box) is not in this render yet.
    const cs = getComments(sessionId).filter((c) => !sending.current.has(c.id))
    const blocks = getReferences(sessionId)
    const rs = getReplies(sessionId)
    if (
      (!sent.trim() &&
        files.length === 0 &&
        cs.length === 0 &&
        blocks.length === 0 &&
        rs.length === 0) ||
      blockedReason ||
      worktreeCleaned ||
      connecting
    )
      return
    const out = withComments(
      cs,
      withBlocks(blocks, withReplies(rs, expandSkillCommand(sent, commands)))
    )
    const ids = cs.map((c) => c.id)
    track(ids, true)
    setText('')
    att.clear()
    setError(null)
    const action =
      pendingResend && fork
        ? fork.executeEditForkResend(out, files)
        : files.length
          ? api.send(sessionId, out, files)
          : api.send(sessionId, out)
    action.then(
      () => {
        track(ids, false)
        removeComments(sessionId, ids)
        dropReferences(sessionId, blocks)
        dropReplies(sessionId, rs)
      },
      (e: unknown) => {
        track(ids, false)
        // Never lose what the user typed: put it back unless they've started typing again.
        setText((cur) => (cur === '' ? sent : cur))
        for (const file of files) att.add(file)
        setError(
          /\bMCP_[A-Z_]+\b/.test(String(e))
            ? mcpError(e, t)
            : e instanceof Error
              ? e.message
              : String(e)
        )
      }
    )
  }
  // "Send now" from the diff pane (Ctrl+Enter): the same as pressing send here.
  const submitRef = useRef(submit)
  useEffect(() => {
    submitRef.current = submit
  })
  useEffect(() => {
    const onSubmit = (e: Event): void => {
      const d = (e as CustomEvent<{ sessionId: string }>).detail
      if (d?.sessionId === sessionId) submitRef.current()
    }
    window.addEventListener('agy:submit-comments', onSubmit)
    return () => window.removeEventListener('agy:submit-comments', onSubmit)
  }, [sessionId])

  const lastSent = (): string | undefined => {
    for (let i = view.items.length - 1; i >= 0; i--) {
      const it = view.items[i]
      if (it.type === 'user') return it.text
    }
    return undefined
  }

  const sendable = pending.comments.filter((c) => !inflight.has(c.id)).length
  const editingReply = editing ? replies.find((x) => x.id === editing.id) : undefined
  const empty =
    !text.trim() &&
    att.items.length === 0 &&
    sendable === 0 &&
    refs.length === 0 &&
    replies.length === 0
  const showStop = running && empty

  const modelName = model?.options.find((x) => x.value === model.currentValue)?.name
  const petMoodNow = usePetMood(view, usage, modelName)

  return (
    <div
      className="composer"
      data-testid="composer"
      ref={boxRef}
      aria-busy={connecting || undefined}
    >
      <DropVeil zone={dropZone} />
      <QuotaBanner
        usage={usage}
        modelName={modelName}
        models={model?.options ?? []}
        onPick={(value) => void api.setConfig(sessionId, 'model', value)}
      />
      {plugins.flatMap((p) =>
        (p.slots.composerBanners ?? []).map((Banner, i) => (
          <SlotBoundary key={`${p.manifest.id}:${i}`} pluginId={p.manifest.id}>
            <Banner host={hostFor(p.manifest.id)} sessionId={sessionId} />
          </SlotBoundary>
        ))
      )}
      <QueueList
        sessionId={sessionId}
        items={queue}
        api={api}
        running={running}
        onEdit={(t, attachments) => {
          setText(t)
          for (const a of attachments ?? []) att.add(a)
          inputRef.current?.focus()
        }}
      />
      {slash.open && (
        <SlashMenu
          items={slash.items}
          index={slash.index}
          onPick={(i) => setText(slash.items[i].draft ?? '/' + slash.items[i].name + ' ')}
        />
      )}
      {pending.comments.length > 0 && (
        <div className="comments-chip" role="status">
          <span>
            {pending.comments.length === 1
              ? t('commentsPendingOne')
              : t('commentsPending', { n: pending.comments.length })}
          </span>
          <span aria-hidden="true">·</span>
          <button type="button" className="link-button" onClick={requestOpenDiff}>
            {t('commentsView')}
          </button>
          <span aria-hidden="true">·</span>
          <button type="button" className="link-button" onClick={pending.clear}>
            {t('commentsClear')}
          </button>
        </div>
      )}
      <AttachmentChips items={att.items} onRemove={att.remove} />
      {replies.length > 0 && (
        <ul className="reply-cards" aria-label={t('replies')}>
          {replies.map((r) => (
            <li key={r.id} className="reply-card">
              <button
                type="button"
                className="reply-card-body"
                aria-label={t('editReply')}
                title={t('editReply')}
                onClick={(e) => {
                  const b = e.currentTarget.getBoundingClientRect()
                  setEditing({
                    id: r.id,
                    anchor: { left: b.left, right: b.right, top: b.top, bottom: b.bottom }
                  })
                }}
              >
                <span className="reply-quote">{r.quote}</span>
                <span className="reply-text">{r.text}</span>
                <span className="reply-tag">{t('reply')}</span>
              </button>
              <button
                type="button"
                className="icon-button reply-card-remove"
                aria-label={t('removeReply')}
                onClick={() => removeReply(sessionId, r.id)}
              >
                <Icon name="x" size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {editing && editingReply && (
        <ReplyBox
          quote={editingReply.quote}
          initial={editingReply.text}
          anchor={editing.anchor}
          onClose={() => setEditing(null)}
          onSubmit={(next) => {
            updateReply(sessionId, editingReply.id, next)
            setEditing(null)
            inputRef.current?.focus()
          }}
        />
      )}
      {refs.length > 0 && (
        <ul className="attachments references" aria-label={t('references')}>
          {refs.map((r, i) => (
            <li key={i} className="attachment reference" title={r.label}>
              <Icon name="file" size={14} />
              <span className="attachment-name">
                {t('referenceChip', { label: r.label, n: referenceChars(r).toLocaleString() })}
              </span>
              <button
                type="button"
                className="icon-button"
                aria-label={`${t('removeReference')}: ${r.label}`}
                onClick={() => removeReference(sessionId, i)}
              >
                <Icon name="x" size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {view.applying && (
        <div className="composer-status" role="status">
          {t('applyingSettings')}
        </div>
      )}
      {mention.open && (
        <MentionMenu items={mention.items} index={mention.index} onPick={pickMention} />
      )}
      {pendingResend && fork && (
        <div className="fork-resend-banner" role="status">
          <Icon name="branch" size={13} />
          <span>
            {pendingResend.baseTurn >= 1
              ? t('editForkResendBanner', { turn: pendingResend.baseTurn })
              : t('editForkResendFirstBanner')}
          </span>
          <button
            type="button"
            className="icon-button"
            aria-label={t('cancel')}
            onClick={() => fork.cancelEditForkResend()}
          >
            <Icon name="x" size={12} />
          </button>
        </div>
      )}
      <textarea
        ref={inputRef}
        onPaste={(e) => {
          const files = [...(e.clipboardData?.files ?? [])]
          if (
            !files.some(
              (f) =>
                f.type.startsWith('image/') ||
                f.type.startsWith('audio/') ||
                audioMimeForName(f.name) !== undefined
            )
          )
            return
          e.preventDefault()
          void att.addPasted(files)
        }}
        aria-label={t('message')}
        disabled={worktreeCleaned}
        placeholder={
          worktreeCleaned
            ? t('worktreeCleanedBanner')
            : running
              ? t('queuePlaceholder')
              : t('replyPlaceholder')
        }
        value={text}
        rows={1}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (mention.open && !e.nativeEvent.isComposing) {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              mention.move(e.key === 'ArrowDown' ? 1 : -1)
              return
            }
            if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
              e.preventDefault()
              pickMention(mention.index)
              return
            }
            if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              mention.close()
              return
            }
          }
          if (slash.open && !e.nativeEvent.isComposing) {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              slash.move(e.key === 'ArrowDown' ? 1 : -1)
              return
            }
            if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
              e.preventDefault()
              setText(slash.items[slash.index].draft ?? '/' + slash.items[slash.index].name + ' ')
              return
            }
            if (e.key === 'Escape') {
              // handled here, so the window-level Esc (interrupt / close settings) doesn't fire
              e.preventDefault()
              e.stopPropagation()
              slash.close()
              return
            }
          }
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            submit()
          } else if (e.key === 'ArrowUp' && text === '' && !e.nativeEvent.isComposing) {
            // Like a shell: Up in an empty box brings back the last message to edit and resend.
            const prev = lastSent()
            if (prev) {
              e.preventDefault()
              setText(prev)
            }
          }
        }}
      />
      {error && (
        <div className="composer-error" role="alert">
          {error}
        </div>
      )}
      <div className="composer-bar" data-testid="composer-controls">
        {view.cwd ? (
          <WorkspaceScopeMenu
            primary={view.cwd}
            extraDirs={view.additionalDirectories ?? []}
            disabled={worktreeCleaned || connecting || view.applying}
            onAdd={async () => {
              const picked = await api.pickFolder()
              if (!picked || !view.cwd) return
              const next = appendUniqueDir(view.cwd, view.additionalDirectories ?? [], picked)
              if (!next) return
              try {
                const res = await api.setAdditionalDirectories(sessionId, next)
                if (res === 'deferred') toast({ text: t('workspaceScopeDeferred') })
              } catch {
                setError(t('workspaceScopeUpdateFailed'))
              }
            }}
            onRemove={async (dir) => {
              const next = (view.additionalDirectories ?? []).filter((d) => d !== dir)
              try {
                const res = await api.setAdditionalDirectories(sessionId, next)
                if (res === 'deferred') toast({ text: t('workspaceScopeDeferred') })
              } catch {
                setError(t('workspaceScopeUpdateFailed'))
              }
            }}
          />
        ) : (
          <span className="pill static" data-control="folder">
            <Icon name="folder" size={14} />
          </span>
        )}
        <PillMenu
          control="mode"
          label={t('permissionMode')}
          icon="shield"
          tone={mode && mode.currentValue !== 'default' ? mode.currentValue : undefined}
          open={menu?.which === 'mode'}
          onOpenChange={(o) => setMenu(o ? { which: 'mode' } : null)}
          groups={[
            ...(mode
              ? [
                  {
                    id: 'mode',
                    options: withDanger(localized(mode)),
                    current: mode.currentValue,
                    onPick: guard(setConfig('mode'))
                  }
                ]
              : []),
            ...(skills.features.length > 0
              ? [
                  {
                    id: 'skills',
                    label: t('desktopFeatures'),
                    toggles: true,
                    options: skills.features.map((f) => ({
                      value: f.key,
                      name: f.label[lang],
                      disabled: !canLoadSession,
                      description: canLoadSession ? undefined : t('MCP_NO_LOAD'),
                      checked: f.on
                    })),
                    onPick: toggleFeature
                  }
                ]
              : []),
            ...(mounts.length
              ? [
                  {
                    id: 'mcp',
                    label: t('appMcpSession'),
                    toggles: true,
                    options: mounts.map((m) => ({
                      value: m.id,
                      name: m.id,
                      checked: m.on,
                      disabled: m.disabled || !canLoadSession,
                      description: !canLoadSession
                        ? t('MCP_NO_LOAD')
                        : m.issue
                          ? mcpError(m.issue, t)
                          : m.state === 'submitted' && m.connection
                            ? {
                                connected: lang === 'zh' ? '已连接' : 'Connected',
                                connecting: lang === 'zh' ? '连接中' : 'Connecting',
                                disconnected: lang === 'zh' ? '未连接' : 'Disconnected',
                                error:
                                  lang === 'zh'
                                    ? '连接失败，请在扩展页检测'
                                    : 'Connection failed. Check in Extensions.'
                              }[m.connection]
                            : t(
                                (
                                  {
                                    blocked: 'MCP_REVOKED',
                                    off: 'appMcpOff',
                                    submitted: 'appMcpSubmitted',
                                    pending: 'featureDeferred',
                                    failed: 'appMcpFailed'
                                  } as const
                                )[m.state]
                              )
                    })),
                    onPick: toggleMcp
                  }
                ]
              : [])
          ]}
        >
          <span className="label">{nameOf(mode) ?? t('mode')}</span>
        </PillMenu>
        <PillMenu
          control="model"
          label={t('model')}
          icon="sparkle"
          open={menu?.which === 'model'}
          focusGroup={menu?.which === 'model' ? menu.focus : undefined}
          onOpenChange={(o) => setMenu(o ? { which: 'model', focus: 'model' } : null)}
          groups={[
            ...(model
              ? [
                  {
                    id: 'model',
                    label: t('model'),
                    options: model.options,
                    current: model.currentValue,
                    onPick: setConfig('model')
                  }
                ]
              : []),
            ...(thought
              ? [
                  {
                    id: 'thought',
                    label: t('thinking'),
                    options: localized(thought),
                    current: thought.currentValue,
                    onPick: setConfig('thought_level')
                  }
                ]
              : [])
          ]}
        >
          <span className="label">{nameOf(model) ?? t('model')}</span>
          {thought && <span className="sub">{nameOf(thought)}</span>}
        </PillMenu>
        <MoreOptionsMenu
          options={view.configOptions}
          valueOf={(o) => o.currentValue}
          open={menu?.which === 'more'}
          onOpenChange={(o) => setMenu(o ? { which: 'more' } : null)}
          onPick={(id, value) => void api.setConfig(sessionId, id, value)}
        />
        <button
          type="button"
          className="icon-button attach-button"
          aria-label={t('attachFiles')}
          title={t('attachFiles')}
          onClick={() => void att.pick()}
        >
          <Icon name="paperclip" size={15} />
        </button>
        <span className="spacer" />
        <QuotaRing
          usage={usage}
          modelName={modelName}
          fallback={view.tierName}
          onOpenUsage={onOpenUsage}
          quotaRefreshState={quotaRefreshState}
          onRefreshQuota={onRefreshQuota}
        />
        {showStop ? (
          <button
            type="button"
            className="send-button stop"
            aria-label={t('stop')}
            title={t('stopTip')}
            onClick={() => void api.cancel(sessionId)}
          >
            <Icon name="stop" size={14} />
          </button>
        ) : (
          <button
            type="button"
            className="send-button"
            aria-label={t('send')}
            title={
              connecting
                ? t('connectingSession')
                : (blockedReason ?? (running ? t('queueTip') : t('sendTip')))
            }
            disabled={empty || !!blockedReason || worktreeCleaned || connecting}
            onClick={submit}
          >
            <Icon name="arrowUp" size={16} />
          </button>
        )}
      </div>
      {pet?.enabled && <Pet mood={petMoodNow} coat={pet.coat} />}
      {fullAccessDialog}
    </div>
  )
}
