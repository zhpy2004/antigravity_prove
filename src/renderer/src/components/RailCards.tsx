import { useContext, useEffect, useRef, useState } from 'react'
import { FilePreviewContext } from '../file-links'
import { fileUrlToPath, folderName } from '../../../shared/paths'
import type { ChangesSummary } from '../../../shared/git-types'
import type { SessionSummary, SessionView, ToolKind } from '../../../shared/types'
import type { AgyApi } from '../../../shared/ipc-contract'
import { Icon } from './Icon'
import { useI18n, type MessageKey } from '../i18n'
import { runPluginItem } from '../menu-actions'
import { SlotBoundary, usePlugins } from '../plugins/PluginProvider'
import { ContextMenu, type ContextMenuItem } from './SelectionMenu'

/** Collapsible card in the session rail (same look as the Context card). */
export function RailCard({
  title,
  aside,
  children
}: {
  title: string
  /** Control shown on the title row, outside the collapse button (buttons cannot nest). */
  aside?: React.ReactNode
  children: React.ReactNode
}): React.JSX.Element {
  const [open, setOpen] = useState(true)
  const head = (
    <button
      type="button"
      className="rail-card-head"
      aria-expanded={open}
      onClick={() => setOpen(!open)}
    >
      <h4>{title}</h4>
      <Icon name={open ? 'chevronDown' : 'chevronRight'} size={14} />
    </button>
  )
  return (
    <section className="rail-card" aria-label={title}>
      {aside ? (
        <div className="rail-card-headrow">
          {head}
          {aside}
        </div>
      ) : (
        head
      )}
      {open && <div className="rail-card-body">{children}</div>}
    </section>
  )
}

function CopyButton({ text, label }: { text: string; label: string }): React.JSX.Element {
  const { t } = useI18n()
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(t)
  }, [copied])
  return (
    <button
      type="button"
      className="icon-button copy-button"
      aria-label={label}
      title={copied ? t('copied') : label}
      onClick={() => {
        navigator.clipboard?.writeText(text).then(
          () => setCopied(true),
          () => {}
        )
      }}
    >
      <Icon name={copied ? 'check' : 'copy'} size={13} />
    </button>
  )
}

/** Where the session runs and what it runs with; values are agy's own (configOptions). */
export function SessionCard({
  view,
  summary = null,
  row
}: {
  view: SessionView
  summary?: ChangesSummary | null
  /** The session's sidebar row: carries the worktree annotation (state and source branch). */
  row?: SessionSummary
}): React.JSX.Element {
  const { t, optionName } = useI18n()
  const nameOf = (id: string): string | undefined => {
    const o = view.configOptions.find((x) => x.id === id)
    if (!o) return undefined
    return optionName(id, o.currentValue, o.options.find((x) => x.value === o.currentValue)?.name)
  }
  const model = nameOf('model')
  const thought = nameOf('thought_level')
  const mode = nameOf('mode')
  const repo = summary?.repo.kind === 'repo' ? summary.repo : null
  const worktree = row?.worktree
  return (
    <RailCard title={t('session')}>
      <dl className="rail-facts">
        {view.cwd && (
          <>
            <dt>{t('folder')}</dt>
            <dd className="fact-copy">
              <span className="fact-path" title={view.cwd}>
                <bdi>{view.cwd}</bdi>
              </span>
              <CopyButton text={view.cwd} label={t('copyFolder')} />
            </dd>
          </>
        )}
        {(repo?.branch || repo?.head) && (
          <>
            <dt>{t('branchLabel')}</dt>
            <dd>
              <span>{repo.branch ?? repo.head?.slice(0, 7)}</span>
              {worktree === 'ready' && <span className="fact-badge">{t('worktree')}</span>}
            </dd>
          </>
        )}
        {worktree === 'removed' && (
          <>
            <dt>{t('worktree')}</dt>
            <dd>{t('worktreeCleaned')}</dd>
          </>
        )}
        {worktree && row?.sourceBranch && (
          <>
            <dt>{t('sourceBranch')}</dt>
            <dd>{row.sourceBranch}</dd>
          </>
        )}
        {model && (
          <>
            <dt>{t('model')}</dt>
            <dd>
              <span>{model}</span>
              {thought && <span className="fact-sub">{thought}</span>}
            </dd>
          </>
        )}
        {mode && (
          <>
            <dt>{t('mode')}</dt>
            <dd>{mode}</dd>
          </>
        )}
        <dt>{t('id')}</dt>
        <dd className="fact-copy">
          <span className="fact-path mono" title={view.sessionId}>
            {view.sessionId}
          </span>
          <CopyButton text={view.sessionId} label={t('copyId')} />
        </dd>
      </dl>
    </RailCard>
  )
}

const CHANGE_LABEL: Partial<Record<ToolKind, MessageKey>> = {
  edit: 'edited',
  delete: 'deleted',
  move: 'moved'
}

/** Files the agent changed or read in this session (from its tool calls), changed ones first. */
function filesTouched(view: SessionView): { path: string; label: MessageKey }[] {
  const changed = new Map<string, { path: string; label: MessageKey }>()
  const read = new Map<string, { path: string; label: MessageKey }>()
  for (const it of view.items) {
    if (it.type !== 'tool' || it.status === 'failed' || it.name.startsWith('mcp_agyhost_')) continue
    const label = CHANGE_LABEL[it.kind] ?? (it.kind === 'read' ? 'read' : null)
    if (!label) continue
    for (const path of it.paths) {
      const key = path.toLowerCase()
      if (label === 'read') {
        if (!changed.has(key) && !read.has(key)) read.set(key, { path, label })
      } else {
        read.delete(key)
        changed.set(key, { path, label })
      }
    }
  }
  return [...changed.values(), ...read.values()]
}

export function FilesCard({
  view,
  sessionId,
  api
}: {
  view: SessionView
  sessionId: string
  api: AgyApi
}): React.JSX.Element {
  const { t } = useI18n()
  const files = filesTouched(view)
  const open = useContext(FilePreviewContext)
  return (
    <RailCard title={t('files')}>
      {files.length === 0 ? (
        <div className="rail-empty">{t('noFiles')}</div>
      ) : (
        <ul className="rail-files">
          {files.map((f) => (
            <li key={f.path} title={f.path}>
              <button
                type="button"
                className="file-name"
                onClick={(e) => open({ path: fileUrlToPath(f.path) ?? f.path }, e.currentTarget)}
              >
                {folderName(f.path)}
              </button>
              <span className={`file-badge${f.label === 'read' ? '' : ' changed'}`}>
                {t(f.label)}
              </span>
              <FileRowMenu path={f.path} sessionId={sessionId} api={api} />
            </li>
          ))}
        </ul>
      )}
    </RailCard>
  )
}

/**
 * The `⋯` button of one row in the Files card (shown on hover and keyboard focus): show the file
 * in the file manager, then each enabled plugin's file menu items.
 */
function FileRowMenu({
  path,
  sessionId,
  api
}: {
  /** The file's absolute path. */
  path: string
  sessionId: string
  api: AgyApi
}): React.JSX.Element {
  const { t, lang } = useI18n()
  const { enabled } = usePlugins()
  const button = useRef<HTMLButtonElement>(null)
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const name = folderName(path)

  const open = (): void => {
    const r = button.current?.getBoundingClientRect()
    setAt({ x: r?.left ?? 0, y: r?.bottom ?? 0 })
  }
  const items: ContextMenuItem[] = [
    {
      id: 'reveal',
      label: t('revealInFolder'),
      icon: <Icon name="folder" size={14} />,
      run: () => void api.revealPath(path).catch(() => {})
    },
    ...enabled.flatMap((p) =>
      (p.slots.fileMenuItems ?? []).map((it) => ({
        id: `${p.manifest.id}:${it.id}`,
        label: it.label[lang],
        icon: it.icon ? <SlotBoundary pluginId={p.manifest.id}>{it.icon}</SlotBoundary> : undefined,
        run: () => runPluginItem(p.manifest.id, () => it.run({ sessionId, path }))
      }))
    )
  ]
  return (
    <>
      <button
        ref={button}
        type="button"
        className="file-more"
        aria-haspopup="menu"
        aria-expanded={at !== null}
        aria-label={t('fileMenuFor', { name })}
        title={t('fileMenu')}
        onClick={open}
      >
        <Icon name="more" size={14} />
      </button>
      {at && (
        <ContextMenu
          items={items}
          position={at}
          label={t('fileMenuFor', { name })}
          onClose={() => setAt(null)}
        />
      )}
    </>
  )
}
