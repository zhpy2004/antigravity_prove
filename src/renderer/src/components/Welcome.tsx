import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { RepoState, BranchList, WorktreeStep } from '../../../shared/git-types'
import type { AccountQuotaRefreshState, AgyApi } from '../../../shared/ipc-contract'
import { folderName, normalizeCwd } from '../../../shared/paths'
import type { Attachment, ConfigOption, SessionInit, SessionSummary } from '../../../shared/types'
import { Icon } from './Icon'
import { PillMenu } from './PillMenu'
import { MoreOptionsMenu } from './MoreOptionsMenu'
import { orderedConfigIds } from '../../../shared/config-order'
import { useSessionFeatures } from '../plugins/use-session-features'
import { useFullAccessGuard, withDanger } from './use-full-access-guard'
import { QuotaBanner, ringStatus } from './QuotaHint'
import { Pet } from './Pet'
import { petMood, type PetCoat } from '../pet'
import { UsageOverview } from './UsageOverview'
import { SlashMenu } from './SlashMenu'
import { useSlash, type SlashCommand } from '../slash'
import { useAttachments } from '../attachments'
import { audioMimeForName } from '../../../shared/attachments'
import { AttachmentChips } from './AttachmentTray'
import { DropVeil } from './FileDrop'
import { useFileDrop } from '../file-drop'
import { MentionMenu } from './MentionMenu'
import { hasMentionToken, removeMentionToken, useMention } from '../mention'
import type { AgyCliResult } from '../../../shared/agy-cli-data'
import { useI18n, type MessageKey } from '../i18n'
import { writeDraft } from '../drafts'
import { WorktreeControls, WorktreeProgress } from './WorktreeControls'
import { WorkspaceScopeMenu } from './WorkspaceScopeMenu'
import { appendUniqueDir, dirKey } from './workspace-scope'

const LAST_FOLDER = 'welcome.lastFolder'

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
function writeStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* ignore */
  }
}
/** Project folders of recent sessions, newest first (agy spells one folder several ways). */
function recentFolders(sessions: SessionSummary[], max = 4): string[] {
  const latest = new Map<string, { path: string; at: number }>()
  for (const s of sessions) {
    if (!s.cwd || s.inProject === false) continue
    const path = normalizeCwd(s.cwd)
    const key = path.toLowerCase()
    const at = s.updatedAt ? Date.parse(s.updatedAt) || 0 : 0
    const prev = latest.get(key)
    if (!prev || at > prev.at) latest.set(key, { path, at })
  }
  return [...latest.values()]
    .sort((a, b) => b.at - a.at)
    .slice(0, max)
    .map((f) => f.path)
}

/** Milliseconds, for the dev-only start-up timings. */
const clock = (): number => performance.now()

type LaunchStep = 'worktree' | 'session' | 'config'
interface Launch {
  message: string
  files: Attachment[]
  worktree: boolean
  step: LaunchStep
}

/** The first message and the start-up steps, shown in place of the welcome content. */
function LaunchView({ launch }: { launch: Launch }): React.JSX.Element {
  const { t } = useI18n()
  const order: LaunchStep[] = [
    ...(launch.worktree ? ['worktree' as const] : []),
    'session',
    'config'
  ]
  const at = order.indexOf(launch.step)
  const label: Record<LaunchStep, [MessageKey, MessageKey]> = {
    worktree: ['launchWorktree', 'launchWorktreeDone'],
    session: ['launchSession', 'launchSessionDone'],
    config: ['launchConfig', 'launchConfig']
  }
  return (
    <div className="chat welcome-launch" role="log" aria-label={t('launchLabel')}>
      <div className="column">
        <div className="user-row">
          <div className="msg user">
            {launch.message}
            {launch.files.length > 0 && <AttachmentChips items={launch.files} />}
          </div>
        </div>
        <ol className="launch-steps">
          {order.map((step, i) => {
            const state = i < at ? 'done' : i === at ? 'active' : 'todo'
            return (
              <li
                key={step}
                className={`launch-step ${state}`}
                // the worktree step is announced by the progress line in the composer
                role={state === 'active' && step !== 'worktree' ? 'status' : undefined}
              >
                {state === 'done' ? (
                  <Icon name="check" size={13} />
                ) : (
                  <span className="launch-dot" aria-hidden="true" />
                )}
                <span>{t(label[step][state === 'done' ? 1 : 0])}</span>
              </li>
            )
          })}
        </ol>
      </div>
    </div>
  )
}

/**
 * New-session screen: pick a folder, mode and model, type the first message. The session
 * is only created when that message is sent (agy does not list empty sessions), and the
 * chosen mode/model are applied to it before the message goes out. The option lists come
 * from the last session the app saw (`configOptions`); without them no pickers are shown.
 */
export function Welcome({
  api,
  onCreated,
  configOptions = [],
  initialFolder,
  defaults,
  onDefaultsChange,
  usage,
  commands = [],
  imagesAllowed = true,
  audioAllowed = false,
  worktreePrefs = {},
  onOpenUsage,
  quotaRefreshState,
  onRefreshQuota,
  pet
}: {
  api: AgyApi
  onCreated: (init: SessionInit, cwd: string) => void
  configOptions?: ConfigOption[]
  /** Preselected folder ("New session in …" from the sidebar); else the last one used. */
  initialFolder?: string
  /** New-session mode / model / thinking level (from the app settings). */
  defaults?: Record<string, string>
  /** Saves a pick as the new default; without it picks stay local to this screen. */
  onDefaultsChange?: (next: Record<string, string>) => void
  /** Latest agy /usage result, for the 0% banner. */
  usage?: AgyCliResult
  /** The last slash-command list a session received (no session exists here yet). */
  commands?: SlashCommand[]
  imagesAllowed?: boolean
  audioAllowed?: boolean
  /** Remembered Worktree switch per repo root (settings.git.worktreeByRepo). */
  worktreePrefs?: Record<string, { on: boolean; source?: string }>
  /** "View all" on the usage card: open the usage page in settings. */
  onOpenUsage?: () => void
  quotaRefreshState?: AccountQuotaRefreshState
  onRefreshQuota?: () => void
  /** The desk pet above the input (Settings › General › Appearance). */
  pet?: { enabled: boolean; coat: PetCoat }
}): React.JSX.Element {
  const [folder, setFolder] = useState<string | null>(
    () => initialFolder ?? readStorage(LAST_FOLDER)
  )
  const [extraDirs, setExtraDirs] = useState<string[]>([])
  const [localChoice, setLocalChoice] = useState<Record<string, string>>(() => defaults ?? {})
  const choice = onDefaultsChange ? (defaults ?? {}) : localChoice
  const [menu, setMenu] = useState<null | 'mode' | 'model' | 'more'>(null)
  // Plugin switches for the session about to be made: the defaults, changed only here until
  // the first message creates the session with them.
  const skills = useSessionFeatures(api, null)
  const [skillChoice, setSkillChoice] = useState<Record<string, boolean>>({})
  const skillOn = (key: string, fallback: boolean): boolean => skillChoice[key] ?? fallback
  const [text, setText] = useState('')
  const [cursor, setCursor] = useState(0)
  const pendingCaretRef = useRef<number | null>(null)
  const mentionLinksRef = useRef<{ token: string; path: string }[]>([])
  const slash = useSlash(text, commands)
  const att = useAttachments(api, imagesAllowed, undefined, audioAllowed)
  const mention = useMention(api, folder ?? undefined, text, cursor, extraDirs)
  const pickMention = (i: number): void => {
    const r = mention.pick(i)
    if (!r) return
    pendingCaretRef.current = r.cursor
    setText(r.text)
    setCursor(r.cursor)
    mentionLinksRef.current.push({ token: r.token, path: r.attachment.path })
    att.add(r.attachment)
  }
  const handleTextChange = (next: string, nextCursor: number): void => {
    setText(next)
    setCursor(nextCursor)
    const kept: { token: string; path: string }[] = []
    for (const link of mentionLinksRef.current) {
      if (hasMentionToken(next, link.token)) kept.push(link)
      else att.removeFirst((a) => a.kind === 'file' && a.path === link.path)
    }
    mentionLinksRef.current = kept
  }
  const handleRemoveAttachment = (index: number): void => {
    const item = att.items[index]
    att.remove(index)
    if (!item || item.kind !== 'file') return
    const linkIdx = mentionLinksRef.current.findIndex((l) => l.path === item.path)
    if (linkIdx < 0) return
    const [link] = mentionLinksRef.current.splice(linkIdx, 1)
    setText((cur) => {
      const next = removeMentionToken(cur, link.token)
      setCursor((c) => Math.min(c, next.length))
      return next
    })
  }
  const [busy, setBusy] = useState(false)
  // The first message while agy makes the session (see start()).
  const [launch, setLaunch] = useState<Launch | null>(null)
  const textRef = useRef(text)
  useEffect(() => {
    textRef.current = text
  }, [text])
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    if (pendingCaretRef.current === null || !inputRef.current) return
    const pos = pendingCaretRef.current
    pendingCaretRef.current = null
    inputRef.current.setSelectionRange(pos, pos)
  }, [text])
  const boxRef = useRef<HTMLDivElement>(null)
  // Files dragged over this box show a veil and are attached when dropped.
  const dropZone = useFileDrop(
    () => boxRef.current,
    (files) => void att.addDropped(files)
  )
  const [recent, setRecent] = useState<string[]>([])

  useEffect(() => {
    let live = true
    api.listSessions().then(
      (list) => live && setRecent(recentFolders(list)),
      () => {} // the sidebar reports list errors
    )
    return () => {
      live = false
    }
  }, [api])

  // Repo state of the chosen folder: the Worktree switch exists only for git repos.
  const [infoFor, setInfoFor] = useState<{
    folder: string
    repo: RepoState
    defaultBranch: string | null
    branches: BranchList | null
  } | null>(null)
  useEffect(() => {
    if (!folder) return
    let live = true
    api.repoInfo(folder).then(
      (r) => live && setInfoFor({ ...r, folder }),
      () => {} // not being able to read the repo just hides the switch
    )
    return () => {
      live = false
    }
  }, [api, folder])
  const info = infoFor && infoFor.folder === folder ? infoFor : null
  const [localPrefs, setLocalPrefs] = useState<Record<string, { on: boolean; source?: string }>>({})
  const repoRoot = info?.repo.kind === 'repo' ? info.repo.root : null
  const pref = repoRoot ? (localPrefs[repoRoot] ?? worktreePrefs[repoRoot]) : undefined
  const wtOn = !!pref?.on
  const wtSource = pref?.source ?? info?.defaultBranch ?? info?.branches?.local[0] ?? ''
  const savePref = (next: { on: boolean; source: string }): void => {
    if (!repoRoot) return
    setLocalPrefs((p) => ({ ...p, [repoRoot]: next }))
    // Only the changed key is sent, so nothing else in the settings file is overwritten.
    api.updateSettings({ git: { worktreeByRepo: { [repoRoot]: next } } }).catch((e: unknown) => {
      // Not saved: show what is actually in effect again.
      setLocalPrefs((p) => {
        const rest = { ...p }
        delete rest[repoRoot]
        return rest
      })
      setError(e instanceof Error ? e.message : String(e))
    })
  }
  // Progress of the worktree being created. This window picks the id (`requestId`), so only
  // broadcasts for its own create are shown and Stop can address it before any broadcast.
  const [wt, setWt] = useState<{
    id: string
    step: WorktreeStep | null
    truncated: boolean
  } | null>(null)
  const wtRun = useRef<{ id: string; error?: string; stopped: boolean } | null>(null)
  // A worktree that was created but whose session was not: the next send reuses it.
  const madeRef = useRef<{ id: string; cwd: string; folder: string; source: string } | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  useEffect(
    () =>
      api.onHost((e) => {
        const run = wtRun.current
        if (e.type !== 'worktree' || !run) return
        if (run.id !== e.id) return
        if (e.state === 'failed' && e.error) run.error = e.error
        setWt((w) => ({
          id: run.id,
          step: e.step,
          truncated: !!(w?.truncated || e.truncated)
        }))
      }),
    [api]
  )

  const applyFolder = (path: string): void => {
    setFolder(path)
    setExtraDirs((prev) => prev.filter((d) => dirKey(d) !== dirKey(path)))
    writeStorage(LAST_FOLDER, path)
    inputRef.current?.focus()
  }

  const addExtraDir = async (): Promise<void> => {
    if (!folder) return
    const picked = await api.pickFolder()
    if (!picked) return
    setExtraDirs((prev) => appendUniqueDir(folder, prev, picked) ?? prev)
  }

  const { t, optionName, lang } = useI18n()
  const opt = (id: string): ConfigOption | undefined => configOptions.find((o) => o.id === id)
  const valueOf = (id: string): string | undefined => {
    const o = opt(id)
    const want = choice[id]
    return o && want && o.options.some((x) => x.value === want) ? want : o?.currentValue
  }
  const nameOf = (id: string): string | undefined => {
    const v = valueOf(id)
    return optionName(id, v, opt(id)?.options.find((x) => x.value === v)?.name)
  }
  const localized = (o: ConfigOption): ConfigOption['options'] =>
    o.options.map((x) => ({ ...x, name: optionName(o.id, x.value, x.name) }))
  const { guard, dialog: fullAccessDialog } = useFullAccessGuard()
  // Nothing has been sent yet: it sits idle, works while the session is being made, and looks
  // worried when the first message failed or the quota is used up.
  const ring = ringStatus(usage, nameOf('model'))
  const welcomeMood = petMood({
    running: busy,
    pending: false,
    outcome: error ? 'error' : null,
    quotaEmpty: ring !== null && ring.used >= 1,
    endedAt: null,
    now: 0
  })
  const pick =
    (id: string) =>
    (value: string): void => {
      const next = { ...choice, [id]: value }
      if (onDefaultsChange) onDefaultsChange(next)
      else setLocalChoice(next)
    }

  const choose = async (): Promise<string | null> => {
    const picked = await api.pickFolder()
    if (picked) applyFolder(picked)
    return picked
  }

  const start = async (): Promise<void> => {
    const message = text
    const files = att.items
    if ((!message.trim() && files.length === 0) || busy) return
    setError(null)
    setNotice(null)
    const cwd = folder ?? (await choose())
    if (!cwd) return // picker cancelled: keep the draft
    setBusy(true)
    // Show the message and the start-up steps right away; agy's session/new and the config
    // round trips take a few seconds. The box is free meanwhile; what is typed there becomes the
    // new session's draft, or is put back after the message if the start fails.
    const usesWorktree = !!(wtOn && repoRoot)
    setLaunch({
      message,
      files,
      worktree: usesWorktree,
      step: usesWorktree ? 'worktree' : 'session'
    })
    setText('')
    att.clear()
    let opened = false
    let lapAt = clock()
    const lap = (step: string): void => {
      if (!import.meta.env.DEV) return
      const now = clock()
      console.debug(`[welcome] ${step}: ${Math.round(now - lapAt)} ms`)
      lapAt = now
    }
    try {
      let sessionCwd = cwd
      let worktreeId: string | null = null
      if (usesWorktree) {
        let made = madeRef.current
        // Reuse only for the same folder and source branch; anything else starts afresh.
        if (made && (made.folder !== cwd || made.source !== wtSource)) made = null
        if (!made) {
          const requestId = globalThis.crypto.randomUUID()
          wtRun.current = { id: requestId, stopped: false }
          setWt({ id: requestId, step: null, truncated: false })
          try {
            const r = await api.createWorktree({
              folder: cwd,
              sourceBranch: wtSource,
              firstMessage: message,
              requestId
            })
            made = { ...r, folder: cwd, source: wtSource }
            madeRef.current = made
          } catch (e) {
            const run = wtRun.current
            if (!run?.stopped) {
              setError(run?.error ?? (e instanceof Error ? e.message : String(e)))
            }
            return
          } finally {
            setWt(null)
          }
          // Stop pressed just as it finished: keep the worktree for the next send, make no session.
          if (wtRun.current?.stopped) return
        }
        worktreeId = made.id
        sessionCwd = made.cwd
        lap('worktree')
        setLaunch((l) => l && { ...l, step: 'session' })
      }
      const features = Object.fromEntries(skills.features.map((f) => [f.key, skillOn(f.key, f.on)]))
      const created =
        extraDirs.length > 0
          ? await api.newSession(
              sessionCwd,
              skills.features.length ? features : undefined,
              extraDirs
            )
          : skills.features.length
            ? await api.newSession(sessionCwd, features)
            : await api.newSession(sessionCwd)
      lap('session/new')
      setLaunch((l) => l && { ...l, step: 'config' })
      if (worktreeId) {
        try {
          await api.attachWorktreeSession(worktreeId, created.sessionId)
        } catch (e) {
          // The session exists and works; only the link to its worktree record is missing.
          setNotice(e instanceof Error ? e.message : String(e))
        }
      }
      madeRef.current = null
      writeStorage(LAST_FOLDER, cwd)
      // Apply saved config preferences in deterministic order before the first message.
      let options = created.configOptions
      for (const id of orderedConfigIds(Object.keys(choice))) {
        const want = choice[id]
        const o = options.find((x) => x.id === id)
        if (!want || !o || want === o.currentValue || !o.options.some((x) => x.value === want))
          continue
        // agy answers with the updated list; a level the new model lacks is then skipped.
        const next = await api.setConfig(created.sessionId, id, want)
        options = next ?? options.map((x) => (x.id === id ? { ...x, currentValue: want } : x))
      }
      lap('config')
      writeDraft(created.sessionId, textRef.current)
      opened = true
      onCreated({ ...created, configOptions: options }, sessionCwd)
      setText('')
      await (files.length
        ? api.send(created.sessionId, message, files)
        : api.send(created.sessionId, message))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      wtRun.current = null
      setBusy(false)
      setLaunch(null)
      if (!opened) {
        // Back to the welcome screen with the message (and anything typed since) in the box.
        setText((typed) => (typed.trim() ? `${message}\n\n${typed}` : message))
        for (const f of files) att.add(f)
      }
    }
  }

  const mode = opt('mode')
  const model = opt('model')
  const thought = opt('thought_level')

  return (
    <div className="welcome">
      {launch ? (
        <LaunchView launch={launch} />
      ) : (
        <div className="welcome-main column">
          <h1 className="welcome-title">{t('welcomeTitle')}</h1>
          <UsageOverview
            api={api}
            usage={usage}
            onOpenUsage={onOpenUsage}
            quotaRefreshState={quotaRefreshState}
            onRefreshQuota={onRefreshQuota}
          />
          {recent.length > 0 && (
            <div className="recent-folders" role="group" aria-label={t('recentFolders')}>
              {recent.map((path) => {
                const on = !!folder && normalizeCwd(folder).toLowerCase() === path.toLowerCase()
                return (
                  <button
                    type="button"
                    key={path}
                    className={`chip${on ? ' on' : ''}`}
                    aria-pressed={on}
                    title={path}
                    onClick={() => applyFolder(path)}
                  >
                    <Icon name="folder" size={13} />
                    {folderName(path)}
                  </button>
                )
              })}
            </div>
          )}
        </div>
      )}
      <div className="welcome-compose column">
        <div className="composer" data-testid="composer" ref={boxRef}>
          <DropVeil zone={dropZone} />
          <QuotaBanner
            usage={usage}
            modelName={nameOf('model')}
            models={model?.options ?? []}
            onPick={pick('model')}
          />
          {slash.open && (
            <SlashMenu
              items={slash.items}
              index={slash.index}
              onPick={(i) => {
                const next = `/${slash.items[i].name} `
                setText(next)
                setCursor(next.length)
              }}
            />
          )}
          <AttachmentChips items={att.items} onRemove={handleRemoveAttachment} />
          {mention.open && (
            <MentionMenu items={mention.items} index={mention.index} onPick={pickMention} />
          )}
          <textarea
            ref={inputRef}
            autoFocus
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
            placeholder={launch ? t('launchPlaceholder') : t('welcomePlaceholder')}
            value={text}
            rows={3}
            disabled={busy && !launch}
            onChange={(e) =>
              handleTextChange(e.target.value, e.target.selectionStart ?? e.target.value.length)
            }
            onClick={(e) => setCursor(e.currentTarget.selectionStart ?? text.length)}
            onSelect={(e) => setCursor(e.currentTarget.selectionStart ?? text.length)}
            onKeyUp={(e) => setCursor(e.currentTarget.selectionStart ?? text.length)}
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
                  setText(`/${slash.items[slash.index].name} `)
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
                void start()
              }
            }}
          />
          {wt && (
            <WorktreeProgress
              step={wt.step}
              truncated={wt.truncated}
              onStop={() => {
                if (wtRun.current) wtRun.current.stopped = true
                void api.cancelWorktree(wt.id)
              }}
            />
          )}
          {notice && (
            <div className="composer-notice" role="note">
              {notice}
            </div>
          )}
          {error && (
            <div className="composer-error" role="alert">
              {error}
            </div>
          )}
          {repoRoot && (
            <WorktreeControls
              branches={info?.branches ?? null}
              on={wtOn}
              source={wtSource}
              disabled={busy}
              onToggle={() => savePref({ on: !wtOn, source: wtSource })}
              onSource={(source) => savePref({ on: wtOn, source })}
            />
          )}
          <div className="composer-bar">
            {folder ? (
              <WorkspaceScopeMenu
                primary={folder}
                extraDirs={extraDirs}
                disabled={busy}
                onPickPrimary={() => void choose()}
                onAdd={addExtraDir}
                onRemove={(dir) => setExtraDirs((prev) => prev.filter((d) => d !== dir))}
              />
            ) : (
              <button
                type="button"
                className="pill"
                aria-label={t('chooseFolder')}
                title={t('chooseFolderTip')}
                onClick={() => void choose()}
              >
                <Icon name="folder" size={14} />
                <span className="label">{t('chooseFolder')}</span>
                <Icon name="chevronDown" size={12} />
              </button>
            )}
            {(mode || skills.features.length > 0) && (
              <PillMenu
                control="mode"
                label={t('permissionMode')}
                icon="shield"
                tone={mode && valueOf('mode') !== 'default' ? valueOf('mode') : undefined}
                open={menu === 'mode'}
                onOpenChange={(o) => setMenu(o ? 'mode' : null)}
                onAfterPick={() => inputRef.current?.focus()}
                groups={[
                  ...(mode
                    ? [
                        {
                          id: 'mode',
                          options: withDanger(localized(mode)),
                          current: valueOf('mode'),
                          onPick: guard(pick('mode'))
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
                            checked: skillOn(f.key, f.on)
                          })),
                          onPick: (key: string) => {
                            const f = skills.features.find((x) => x.key === key)
                            if (f) setSkillChoice((c) => ({ ...c, [key]: !skillOn(key, f.on) }))
                          }
                        }
                      ]
                    : [])
                ]}
              >
                <span className="label">{mode ? nameOf('mode') : t('mode')}</span>
              </PillMenu>
            )}
            {model && (
              <PillMenu
                control="model"
                label={t('model')}
                icon="sparkle"
                open={menu === 'model'}
                onOpenChange={(o) => setMenu(o ? 'model' : null)}
                onAfterPick={() => inputRef.current?.focus()}
                groups={[
                  {
                    id: 'model',
                    label: t('model'),
                    options: model.options,
                    current: valueOf('model'),
                    onPick: pick('model')
                  },
                  ...(thought
                    ? [
                        {
                          id: 'thought',
                          label: t('thinking'),
                          options: localized(thought),
                          current: valueOf('thought_level'),
                          onPick: pick('thought_level')
                        }
                      ]
                    : [])
                ]}
              >
                <span className="label">{nameOf('model')}</span>
                {thought && <span className="sub">{nameOf('thought_level')}</span>}
              </PillMenu>
            )}
            <MoreOptionsMenu
              options={configOptions}
              valueOf={(o) => valueOf(o.id) ?? o.currentValue}
              open={menu === 'more'}
              onOpenChange={(o) => setMenu(o ? 'more' : null)}
              onAfterPick={() => inputRef.current?.focus()}
              onPick={(id, value) => pick(id)(value)}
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
            <button
              type="button"
              className="send-button"
              aria-label={t('send')}
              title={t('sendTip')}
              disabled={(!text.trim() && att.items.length === 0) || busy}
              onClick={() => void start()}
            >
              <Icon name="arrowUp" size={16} />
            </button>
          </div>
          {pet?.enabled && <Pet mood={welcomeMood} coat={pet.coat} />}
        </div>
      </div>
      {fullAccessDialog}
    </div>
  )
}
