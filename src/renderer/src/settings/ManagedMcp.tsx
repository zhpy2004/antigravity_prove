import { useEffect, useRef, useState } from 'react'
import type { AgyApi } from '../../../shared/ipc-contract'
import type { ManagedServer, McpDraft, McpChange } from '../../../shared/managed-mcp'
import { folderName } from '../../../shared/paths'
import { useI18n } from '../i18n'
import { mcpError } from '../mcp-error'
import { Icon } from '../components/Icon'
import { McpInspection } from './McpInspection'

function lines(s: string): string[] {
  return s.split(/\r?\n/).filter((v) => v.length > 0)
}

export function ManagedMcp({
  api,
  servers,
  reload,
  failed,
  query,
  editing,
  edit
}: {
  api: AgyApi
  servers: ManagedServer[]
  reload: () => void
  failed: boolean
  query: string
  editing: ManagedServer | null | undefined
  edit: (server: ManagedServer | null | undefined) => void
}): React.JSX.Element {
  const { t, lang } = useI18n()
  const zh = lang === 'zh'
  const [remote, setRemote] = useState(editing?.transport === 'http')
  const [auth, setAuth] = useState<'none' | 'bearer' | 'oauth'>(editing?.auth ?? 'none')
  const [disabledTools, setDisabledTools] = useState<string[]>(editing?.disabledTools ?? [])
  const [initial, setInitial] = useState(editing)
  if (initial !== editing) {
    setInitial(editing)
    setRemote(editing?.transport === 'http')
    setAuth(editing?.auth ?? 'none')
    setDisabledTools(editing?.disabledTools ?? [])
  }
  const dialog = useRef<HTMLDialogElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [formError, setFormError] = useState('')
  const [note, setNote] = useState('')
  const [remove, setRemove] = useState(false)
  useEffect(() => {
    if (editing !== undefined) {
      dialog.current?.showModal()
    }
  }, [editing])
  async function change(action: McpChange): Promise<void> {
    setBusy(true)
    setError('')
    setFormError('')
    setNote('')
    try {
      const result = await api.changeMcp(action)
      if (result === 'cancelled') return
      if (editing !== undefined) {
        dialog.current?.close()
        edit(undefined)
        setRemove(false)
      }
      reload()
      if (result === 'deferred') setNote(t('featureDeferred'))
      if (result === 'failed') setError(t('appMcpDetach'))
    } catch (e) {
      if (editing !== undefined) setFormError(mcpError(e, t))
      else setError(mcpError(e, t))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      {failed && (
        <p role="alert" className="plugin-error">
          {t('MCP_STORAGE')}
        </p>
      )}
      {error && editing === undefined && (
        <p role="alert" className="plugin-error">
          {error}
        </p>
      )}
      {note && (
        <p role="status" className="ext-notice">
          {note}
        </p>
      )}
      {(!query || servers.length > 0) && (
        <>
          <h3>
            {t('appMcp')} · {servers.length}
          </h3>
          {!!servers.length && (
            <ul className="ext-list" aria-label={t('appMcp')}>
              {servers.map((s) => (
                <li className="ext-row managed-server" key={s.id}>
                  <span className="ext-logo">
                    <Icon name="terminal" />
                  </span>
                  <div className="ext-copy">
                    <strong>{s.id}</strong>
                    <p>
                      {s.transport === 'http'
                        ? 'HTTP · ' + new URL(s.command).host
                        : 'stdio · ' + folderName(s.command)}{' '}
                      ·{' '}
                      {t(
                        !s.enabled
                          ? 'pluginDisabled'
                          : s.defaultOn
                            ? 'appMcpDefault'
                            : 'appMcpManual'
                      )}
                    </p>
                  </div>
                  <button
                    className="btn"
                    aria-label={t('appMcpManage') + ' ' + s.id}
                    disabled={busy}
                    onClick={() => {
                      setError('')
                      edit(s)
                    }}
                  >
                    {t('appMcpManage')}
                  </button>
                  <input
                    type="checkbox"
                    role="switch"
                    className="switch"
                    disabled={busy}
                    aria-label={s.id}
                    checked={s.enabled}
                    onChange={(e) =>
                      void change({ kind: 'enable', id: s.id, on: e.target.checked })
                    }
                  />
                </li>
              ))}
            </ul>
          )}
          <p className="ext-notice">{t(servers.length ? 'appMcpHelp' : 'appMcpEmpty')}</p>
        </>
      )}
      <dialog
        className="mcp-form"
        ref={dialog}
        aria-labelledby="mcp-title"
        onCancel={(e) => {
          if (busy) e.preventDefault()
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') e.stopPropagation()
        }}
        onClose={() => {
          if (editing !== undefined) {
            setFormError('')
            edit(undefined)
            setRemove(false)
          }
        }}
      >
        {editing !== undefined && (
          <form
            key={editing?.id ?? 'new'}
            onSubmit={(e) => {
              e.preventDefault()
              if (busy) return
              if (remove && editing) {
                void change({ kind: 'remove', id: editing.id })
                return
              }
              const data = new FormData(e.currentTarget)
              const draft: McpDraft = {
                id: String(data.get('id')).trim(),
                command: String(data.get('command')).trim(),
                args: remote ? [] : lines(String(data.get('args'))),
                env: lines(String(data.get('env') ?? '')).map((s) => s.trim()),
                ...(remote && {
                  transport: 'http' as const,
                  auth,
                  ...(auth === 'oauth' &&
                    !!data.get('clientId') && { clientId: String(data.get('clientId')).trim() })
                }),
                ...(disabledTools.length && { disabledTools }),
                defaultOn: data.has('defaultOn')
              }
              void change({ kind: 'save', draft, editing: !!editing })
            }}
          >
            <h2 id="mcp-title">{t(editing ? 'appMcpEdit' : 'appMcpNew')}</h2>
            <label>
              {t('appMcpId')}
              <input
                name="id"
                required
                maxLength={32}
                readOnly={!!editing}
                defaultValue={editing?.id}
                placeholder="docs"
              />
            </label>
            <label>
              {zh ? '传输方式' : 'Transport'}
              <select
                value={remote ? 'http' : 'stdio'}
                onChange={(e) => {
                  setRemote(e.target.value === 'http')
                  setAuth('none')
                }}
              >
                <option value="stdio">{zh ? '本地 stdio' : 'Local stdio'}</option>
                <option value="http">Streamable HTTP</option>
              </select>
            </label>
            <label key={remote ? 'url' : 'exe'}>
              {remote ? (zh ? '服务地址' : 'Endpoint URL') : t('appMcpExe')}
              <input
                name="command"
                required
                defaultValue={remote === (editing?.transport === 'http') ? editing?.command : ''}
                placeholder={remote ? 'https://example.org/mcp' : 'C:\\Tools\\node.exe'}
              />
            </label>
            {remote ? (
              <>
                <label>
                  {zh ? '认证方式' : 'Authentication'}
                  <select value={auth} onChange={(e) => setAuth(e.target.value as typeof auth)}>
                    <option value="none">{zh ? '无' : 'None'}</option>
                    <option value="bearer">Bearer</option>
                    <option value="oauth">OAuth 2.1</option>
                  </select>
                </label>
                {auth === 'oauth' && (
                  <label>
                    {zh ? '客户端 ID（可选）' : 'Client ID (optional)'}
                    <input name="clientId" defaultValue={editing?.clientId} />
                  </label>
                )}
              </>
            ) : (
              <label>
                {t('appMcpArgs')}
                <textarea
                  name="args"
                  rows={2}
                  spellCheck={false}
                  defaultValue={editing?.args.join('\n')}
                  placeholder="C:\Tools\docs\index.js"
                />
              </label>
            )}
            {(!remote || auth === 'bearer') && (
              <>
                <label key={remote ? 'token' : 'env'}>
                  {remote
                    ? zh
                      ? 'Bearer 令牌的环境变量名'
                      : 'Bearer token environment variable'
                    : t('appMcpEnv')}
                  <textarea
                    name="env"
                    rows={2}
                    spellCheck={false}
                    defaultValue={
                      remote === (editing?.transport === 'http') ? editing?.env.join('\n') : ''
                    }
                    placeholder="DOCS_API_KEY"
                  />
                </label>
                <p>{t('appMcpEnvHelp')}</p>
              </>
            )}
            {editing && !remove && (
              <McpInspection
                api={api}
                server={editing}
                disabled={disabledTools}
                setDisabled={setDisabledTools}
                busy={busy}
                setBusy={setBusy}
              />
            )}
            <label>
              <input name="defaultOn" type="checkbox" defaultChecked={editing?.defaultOn} />{' '}
              {t('appMcpDefault')}
            </label>
            <p role={remove ? 'alert' : undefined}>
              {t(remove ? 'appMcpDelete' : 'appMcpSaveHint')}
            </p>
            {formError && (
              <p className="plugin-error" role="alert">
                {formError}
              </p>
            )}
            <footer>
              {editing && !remove && (
                <button
                  type="button"
                  className="btn danger"
                  disabled={busy}
                  onClick={() => setRemove(true)}
                >
                  {t('remove')}
                </button>
              )}
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => (remove ? setRemove(false) : dialog.current?.close())}
              >
                {t('cancel')}
              </button>
              <button
                type="submit"
                disabled={busy}
                className={remove ? 'btn danger-fill' : 'btn primary'}
              >
                {t(remove ? 'remove' : 'appMcpSave')}
              </button>
            </footer>
          </form>
        )}
      </dialog>
    </>
  )
}
