import { Fragment, useEffect } from 'react'
import type { AgyApi } from '../../../shared/ipc-contract'
import type { AcpToolCall, PermissionResolution, TranscriptItem } from '../../../shared/types'
import { folderName, normalizeAgyPath } from '../../../shared/paths'
import { isEditableOrModal } from '../keyboard-guard'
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

const SUMMARY_KEYS: Record<string, MessageKey> = {
  url: 'permTarget',
  uri: 'permTarget',
  method: 'permMethod',
  path: 'permPath',
  file: 'permPath',
  command: 'permCommand',
  commandline: 'permCommand'
}

function McpArguments({ params }: { params: PermissionItem['params'] }): React.JSX.Element | null {
  const { t } = useI18n()
  const { preview, toolCall } = params
  if (!preview) return null
  const args = toolCall.args ?? {}
  const entries = Object.entries(args)
  if (!entries.length) return <p className="card-sub">{t('permNoArgs')}</p>
  const summary = entries
    .filter(
      ([key, value]) => Object.hasOwn(SUMMARY_KEYS, key.toLowerCase()) && typeof value === 'string'
    )
    .slice(0, 4)
  return (
    <>
      {!!summary.length && (
        <dl className="perm-fields">
          {summary.map(([key, value]) => (
            <Fragment key={key}>
              <dt>{t(SUMMARY_KEYS[key.toLowerCase()])}</dt>
              <dd>
                <bdi>{String(value)}</bdi>
              </dd>
            </Fragment>
          ))}
        </dl>
      )}
      {preview.conflict && <div className="perm-warning">{t('permConflict')}</div>}
      {preview.truncated && <div className="perm-warning">{t('permTruncated')}</div>}
      <details className="perm-args" open={preview.conflict || !summary.length}>
        <summary>
          {t('permArgs')}
          {preview.redacted && ' · ' + t('permRedacted')}
        </summary>
        <pre tabIndex={0}>{JSON.stringify(args, null, 2)}</pre>
      </details>
    </>
  )
}

export function PermissionCard({
  item,
  sessionId,
  api,
  shortcutsActive = true
}: {
  item: PermissionItem
  sessionId: string
  api: AgyApi
  /** Only one open permission card binds Y/A/N keyboard shortcuts at a time. */
  shortcutsActive?: boolean
}): React.JSX.Element {
  const { t } = useI18n()
  const tc = item.params.toolCall
  const diffs = (tc.content ?? []).filter((c): c is DiffContent => c.type === 'diff')
  const { options, canRemember, preview, sensitivePath } = item.params
  const canAllow = options.some((o) => o.kind === 'allow_once')
  const canAllowSession = canAllow && canRemember && !preview
  const canDeny = options.some((o) => o.kind === 'reject_once')
  const reason = !canAllow
    ? 'permNoAllow'
    : preview
      ? 'permMcpOnce'
      : sensitivePath
        ? 'permSensitive'
        : !canRemember
          ? 'permOneOff'
          : null
  const cmd = tc.args?.CommandLine ?? tc.rawInput?.CommandLine
  const command = !preview && typeof cmd === 'string' ? cmd : null
  const rawPath = diffs[0]?.path ?? tc.locations?.[0]?.path ?? null
  const path = rawPath ? normalizeAgyPath(rawPath) : null
  const resolve = (choice: 'allow' | 'deny' | 'cancelled', remember: boolean): void =>
    void api.resolvePermission(sessionId, item.id, choice, remember)

  useEffect(() => {
    if (item.resolution || !shortcutsActive) return
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || e.isComposing || e.repeat) return
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
      if (isEditableOrModal(e.target)) return
      const key = e.key.toLowerCase()
      if (key === 'y' && canAllow) {
        e.preventDefault()
        void api.resolvePermission(sessionId, item.id, 'allow', false)
      } else if (key === 'a' && canAllowSession) {
        e.preventDefault()
        void api.resolvePermission(sessionId, item.id, 'allow', true)
      } else if (key === 'n' && canDeny) {
        e.preventDefault()
        void api.resolvePermission(sessionId, item.id, 'deny', false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    api,
    canAllow,
    canAllowSession,
    canDeny,
    item.id,
    item.resolution,
    sessionId,
    shortcutsActive
  ])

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
      <McpArguments params={item.params} />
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
          {reason && <span className="perm-reason">{t(reason)}</span>}
          {canDeny ? (
            <button type="button" className="btn danger" onClick={() => resolve('deny', false)}>
              {t('deny')}
              {shortcutsActive && (
                <kbd className="perm-kbd" aria-hidden="true">
                  N
                </kbd>
              )}
            </button>
          ) : (
            <button type="button" className="btn" onClick={() => resolve('cancelled', false)}>
              {t('cancel')}
            </button>
          )}
          {!reason && <span className="spacer" />}
          {canAllowSession && (
            <button type="button" className="btn" onClick={() => resolve('allow', true)}>
              {t('allowSession')}
              {shortcutsActive && (
                <kbd className="perm-kbd" aria-hidden="true">
                  A
                </kbd>
              )}
            </button>
          )}
          {canAllow && (
            <button type="button" className="btn primary" onClick={() => resolve('allow', false)}>
              {t('allowOnce')}
              {shortcutsActive && (
                <kbd className="perm-kbd" aria-hidden="true">
                  Y
                </kbd>
              )}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
