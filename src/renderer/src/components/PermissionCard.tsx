import type { AgyApi } from '../../../shared/ipc-contract'
import type { AcpToolCall, PermissionResolution, TranscriptItem } from '../../../shared/types'
import { folderName, normalizeAgyPath } from '../../../shared/paths'
import { Diff } from './Diff'
import { Icon } from './Icon'
import { useI18n, type MessageKey, type Translate } from '../i18n'

type PermissionItem = Extract<TranscriptItem, { type: 'permission' }>
type DiffContent = Extract<NonNullable<AcpToolCall['content']>[number], { type: 'diff' }>

const RESULT: Record<PermissionResolution, MessageKey> = {
  allowed: 'allowed',
  denied: 'denied',
  cancelled: 'cancelled',
  auto: 'allowedAuto'
}

/** "Write out.txt" / "Edit a.txt" / "Run command" instead of agy's "File C:/long/path". */
function actionTitle(
  t: Translate,
  tc: AcpToolCall,
  diffs: DiffContent[],
  path: string | null
): string {
  if (tc.kind === 'execute') return t('runCommand')
  const file = path ? folderName(path) : null
  if (file) {
    if (tc.kind === 'edit')
      return t(diffs.some((d) => d.oldText) ? 'editFile' : 'writeFile', { file })
    if (tc.kind === 'read') return t('readFile', { file })
    if (tc.kind === 'delete') return t('deleteFile', { file })
    if (tc.kind === 'move') return t('moveFile', { file })
  }
  return tc.title ?? tc.name ?? t('toolCall')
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
  const { t } = useI18n()
  const tc = item.params.toolCall
  const diffs = (tc.content ?? []).filter((c): c is DiffContent => c.type === 'diff')
  const command = typeof tc.args?.CommandLine === 'string' ? (tc.args.CommandLine as string) : null
  const rawPath = diffs[0]?.path ?? tc.locations?.[0]?.path ?? null
  const path = rawPath ? normalizeAgyPath(rawPath) : null
  const resolve = (choice: 'allow' | 'deny', remember: boolean): void =>
    void api.resolvePermission(sessionId, item.id, choice, remember)

  return (
    <div
      className={`card permission-card${item.resolution ? ' resolved' : ''}`}
      data-testid="permission-card"
      role="group"
      aria-label={t('permissionRequest')}
    >
      <div className="card-head">
        <Icon name={tc.kind === 'execute' ? 'terminal' : 'shield'} />
        <span className="card-title">{actionTitle(t, tc, diffs, path)}</span>
        {tc.name && <span className="card-tool">{tc.name}</span>}
      </div>
      {path && !command && (
        <div className="card-path" title={path}>
          <bdi>{path}</bdi>
        </div>
      )}
      {command && <pre className="perm-command">{command}</pre>}
      {diffs.map((d, i) => (
        <Diff
          key={i}
          path={normalizeAgyPath(d.path)}
          oldText={d.oldText}
          newText={d.newText}
          showPath={diffs.length > 1}
        />
      ))}
      {item.resolution ? (
        <div className="card-result">{t(RESULT[item.resolution])}</div>
      ) : (
        <div className="card-actions">
          <button type="button" className="btn danger" onClick={() => resolve('deny', false)}>
            {t('deny')}
          </button>
          <span className="spacer" />
          <button type="button" className="btn" onClick={() => resolve('allow', true)}>
            {t('allowSession')}
          </button>
          <button type="button" className="btn primary" onClick={() => resolve('allow', false)}>
            {t('allowOnce')}
          </button>
        </div>
      )}
    </div>
  )
}
