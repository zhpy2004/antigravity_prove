import { useContext, useEffect, useState } from 'react'
import { FilePreviewContext } from '../file-links'
import { fileUrlToPath, folderName } from '../../../shared/paths'
import type { ChangesSummary } from '../../../shared/git-types'
import type { SessionSummary, SessionView, ToolKind } from '../../../shared/types'
import type { AgyApi } from '../../../shared/ipc-contract'
import { CollapsiblePanel } from './CollapsiblePanel'
import { Icon } from './Icon'
import { useI18n, type MessageKey } from '../i18n'
import { useToast } from '../plugins/PluginProvider'
import { usePathMenu } from './use-path-menu'
import { appendUniqueDir } from './workspace-scope'

/** Collapsible card in the session rail (same look as the Context card). */
export function RailCard({
  title,
  aside,
  open: controlledOpen,
  onToggle,
  children
}: {
  title: string
  /** Control shown on the title row, outside the collapse button (buttons cannot nest). */
  aside?: React.ReactNode
  open?: boolean
  onToggle?: () => void
  children: React.ReactNode
}): React.JSX.Element {
  const [localOpen, setLocalOpen] = useState(false)
  const open = controlledOpen ?? localOpen
  const toggle = onToggle ?? (() => setLocalOpen((prev) => !prev))
  const head = (
    <button type="button" className="rail-card-head" aria-expanded={open} onClick={toggle}>
      <h4>{title}</h4>
      <Icon name="chevronRight" size={14} className="disc-chev" />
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
      <CollapsiblePanel open={open}>
        <div className="rail-card-body">{children}</div>
      </CollapsiblePanel>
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
  api,
  summary = null,
  row,
  open,
  onToggle
}: {
  view: SessionView
  api?: AgyApi
  summary?: ChangesSummary | null
  /** The session's sidebar row: carries the worktree annotation (state and source branch). */
  row?: SessionSummary
  open?: boolean
  onToggle?: () => void
}): React.JSX.Element {
  const { t, optionName } = useI18n()
  const toast = useToast()
  const extraDirs = view.additionalDirectories ?? []
  const updateScope = (next: string[]): void => {
    if (!api) return
    void api.setAdditionalDirectories(view.sessionId, next).then(
      (res) => {
        if (res === 'deferred') toast({ text: t('workspaceScopeDeferred') })
      },
      () => toast({ text: t('workspaceScopeUpdateFailed') })
    )
  }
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
    <RailCard title={t('session')} open={open} onToggle={onToggle}>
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
        {extraDirs.length > 0 && (
          <>
            <dt>{t('additionalDirs')}</dt>
            <dd>
              <span className="rail-scope-inline">
                {extraDirs.map((dir) => {
                  const name = folderName(dir)
                  return (
                    <span key={dir} className="rail-scope-chip" title={dir}>
                      <span>{name}</span>
                      {api && (
                        <button
                          type="button"
                          aria-label={t('removeAdditionalDir', { name })}
                          onClick={() => updateScope(extraDirs.filter((d) => d !== dir))}
                        >
                          ×
                        </button>
                      )}
                    </span>
                  )
                })}
                {api && (
                  <button
                    type="button"
                    className="rail-scope-plus"
                    aria-label={t('addAdditionalDir')}
                    title={t('addAdditionalDir')}
                    onClick={() => {
                      void api.pickFolder().then((picked) => {
                        if (!picked || !view.cwd) return
                        const next = appendUniqueDir(view.cwd, extraDirs, picked)
                        if (next) updateScope(next)
                      })
                    }}
                  >
                    +
                  </button>
                )}
              </span>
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
  api,
  open,
  onToggle
}: {
  view: SessionView
  sessionId: string
  api: AgyApi
  open?: boolean
  onToggle?: () => void
}): React.JSX.Element {
  const { t } = useI18n()
  const files = filesTouched(view)
  const openPreview = useContext(FilePreviewContext)
  const paths = usePathMenu(api, sessionId, true)
  return (
    <RailCard title={t('files')} open={open} onToggle={onToggle}>
      {files.length === 0 ? (
        <div className="rail-empty">{t('noFiles')}</div>
      ) : (
        <ul className="rail-files">
          {files.map((f) => {
            const path = fileUrlToPath(f.path) ?? f.path
            const name = folderName(path)
            return (
              <li key={f.path} title={path} onContextMenu={(e) => paths.show(e, path)}>
                <button
                  type="button"
                  className="file-name"
                  onClick={(e) => openPreview({ path }, e.currentTarget)}
                >
                  {name}
                </button>
                <span className={`file-badge${f.label === 'read' ? '' : ' changed'}`}>
                  {t(f.label)}
                </span>
                <button
                  type="button"
                  className="file-more"
                  aria-haspopup="menu"
                  aria-expanded={paths.active === path}
                  aria-label={t('fileMenuFor', { name })}
                  title={t('fileMenu')}
                  onClick={(e) => paths.show(e, path)}
                >
                  <Icon name="more" size={14} />
                </button>
              </li>
            )
          })}
        </ul>
      )}
      {paths.popup}
    </RailCard>
  )
}
