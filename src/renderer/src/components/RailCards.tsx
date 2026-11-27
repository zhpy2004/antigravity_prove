import { useEffect, useState } from 'react'
import { folderName } from '../../../shared/paths'
import type { SessionView, ToolKind } from '../../../shared/types'
import { Icon } from './Icon'

/** Collapsible card in the session rail (same look as the Context card). */
function RailCard({
  title,
  children
}: {
  title: string
  children: React.ReactNode
}): React.JSX.Element {
  const [open, setOpen] = useState(true)
  return (
    <section className="rail-card" aria-label={title}>
      <button
        type="button"
        className="rail-card-head"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <h4>{title}</h4>
        <Icon name={open ? 'chevronDown' : 'chevronRight'} size={14} />
      </button>
      {open && <div className="rail-card-body">{children}</div>}
    </section>
  )
}

function CopyButton({ text, label }: { text: string; label: string }): React.JSX.Element {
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
      title={copied ? 'Copied' : label}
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
export function SessionCard({ view }: { view: SessionView }): React.JSX.Element {
  const nameOf = (id: string): string | undefined => {
    const o = view.configOptions.find((x) => x.id === id)
    return o?.options.find((x) => x.value === o.currentValue)?.name ?? o?.currentValue
  }
  const model = nameOf('model')
  const thought = nameOf('thought_level')
  const mode = nameOf('mode')
  return (
    <RailCard title="Session">
      <dl className="rail-facts">
        {view.cwd && (
          <>
            <dt>Folder</dt>
            <dd className="fact-copy">
              <span className="fact-path" title={view.cwd}>
                <bdi>{view.cwd}</bdi>
              </span>
              <CopyButton text={view.cwd} label="Copy folder path" />
            </dd>
          </>
        )}
        {model && (
          <>
            <dt>Model</dt>
            <dd>
              <span>{model}</span>
              {thought && <span className="fact-sub">{thought}</span>}
            </dd>
          </>
        )}
        {mode && (
          <>
            <dt>Mode</dt>
            <dd>{mode}</dd>
          </>
        )}
        <dt>ID</dt>
        <dd className="fact-copy">
          <span className="fact-path mono" title={view.sessionId}>
            {view.sessionId}
          </span>
          <CopyButton text={view.sessionId} label="Copy session id" />
        </dd>
      </dl>
    </RailCard>
  )
}

const CHANGE_LABEL: Partial<Record<ToolKind, string>> = {
  edit: 'Edited',
  delete: 'Deleted',
  move: 'Moved'
}

/** Files the agent changed or read in this session (from its tool calls), changed ones first. */
function filesTouched(view: SessionView): { path: string; label: string }[] {
  const changed = new Map<string, { path: string; label: string }>()
  const read = new Map<string, { path: string; label: string }>()
  for (const it of view.items) {
    if (it.type !== 'tool' || it.status === 'failed' || it.name.startsWith('mcp_agyhost_')) continue
    const label = CHANGE_LABEL[it.kind] ?? (it.kind === 'read' ? 'Read' : null)
    if (!label) continue
    for (const path of it.paths) {
      const key = path.toLowerCase()
      if (label === 'Read') {
        if (!changed.has(key) && !read.has(key)) read.set(key, { path, label })
      } else {
        read.delete(key)
        changed.set(key, { path, label })
      }
    }
  }
  return [...changed.values(), ...read.values()]
}

export function FilesCard({ view }: { view: SessionView }): React.JSX.Element {
  const files = filesTouched(view)
  return (
    <RailCard title="Files">
      {files.length === 0 ? (
        <div className="rail-empty">No files touched yet</div>
      ) : (
        <ul className="rail-files">
          {files.map((f) => (
            <li key={f.path} title={f.path}>
              <span className="file-name">{folderName(f.path)}</span>
              <span className={`file-badge${f.label === 'Read' ? '' : ' changed'}`}>{f.label}</span>
            </li>
          ))}
        </ul>
      )}
    </RailCard>
  )
}
