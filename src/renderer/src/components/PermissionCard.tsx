import type { AgyApi } from '../../../shared/ipc-contract'
import type { PermissionResolution, TranscriptItem } from '../../../shared/types'
import { normalizeAgyPath } from '../../../shared/paths'
import { Icon } from './Icon'

type PermissionItem = Extract<TranscriptItem, { type: 'permission' }>

const RESULT: Record<PermissionResolution, string> = {
  allowed: 'Allowed',
  denied: 'Denied',
  cancelled: 'Cancelled',
  auto: 'Allowed automatically'
}

export function PermissionCard({
  item,
  sessionId,
  api
}: {
  item: PermissionItem
  sessionId: string
  api: AgyApi
}): React.JSX.Element {
  const tc = item.params.toolCall
  const diffs = (tc.content ?? []).filter(
    (c): c is Extract<typeof c, { type: 'diff' }> => c.type === 'diff'
  )
  const command = typeof tc.args?.CommandLine === 'string' ? (tc.args.CommandLine as string) : null
  const resolve = (choice: 'allow' | 'deny', remember: boolean): void =>
    void api.resolvePermission(sessionId, item.id, choice, remember)

  return (
    <div
      className="card permission-card"
      data-testid="permission-card"
      role="group"
      aria-label="Permission request"
    >
      <div className="card-head">
        <Icon name="shield" />
        <span className="card-title">{tc.title ?? tc.name}</span>
      </div>
      {tc.name && <div className="card-sub">Antigravity wants to run {tc.name}</div>}
      {command && <pre className="perm-command">{command}</pre>}
      {diffs.map((d, i) => (
        <div className="diff" key={i}>
          <div className="diff-path">{normalizeAgyPath(d.path)}</div>
          {d.oldText !== undefined && <pre className="diff-old">{d.oldText}</pre>}
          <pre className="diff-new">{d.newText}</pre>
        </div>
      ))}
      {item.resolution ? (
        <div className="card-result">{RESULT[item.resolution]}</div>
      ) : (
        <div className="card-actions">
          <button type="button" className="btn danger" onClick={() => resolve('deny', false)}>
            Deny
          </button>
          <button type="button" className="btn" onClick={() => resolve('allow', true)}>
            Allow for this session
          </button>
          <button type="button" className="btn primary" onClick={() => resolve('allow', false)}>
            Allow once
          </button>
        </div>
      )}
    </div>
  )
}
