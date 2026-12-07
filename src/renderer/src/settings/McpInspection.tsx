import { useState } from 'react'
import type { AgyApi } from '../../../shared/ipc-contract'
import type { InspectAction, McpInspection as Inventory } from '../../../shared/extensions'
import type { ManagedServer } from '../../../shared/managed-mcp'
import { useI18n } from '../i18n'
import { mcpError } from '../mcp-error'

export function McpInspection({
  api,
  server,
  disabled,
  setDisabled,
  busy,
  setBusy
}: {
  api: AgyApi
  server: ManagedServer
  disabled: string[]
  setDisabled: (names: string[]) => void
  busy: boolean
  setBusy: (busy: boolean) => void
}): React.JSX.Element {
  const { lang, t } = useI18n()
  const zh = lang === 'zh'
  const [inventory, setInventory] = useState<Inventory>()
  const [output, setOutput] = useState('')
  const [error, setError] = useState('')
  const [args, setArgs] = useState<Record<string, string>>({})
  const id = server.id
  async function inspect(a: InspectAction): Promise<void> {
    setBusy(true)
    setOutput('')
    setError('')
    try {
      const r = await api.inspectMcp(a)
      if (r.inventory) setInventory(r.inventory)
      if (r.text) setOutput(r.text)
      if (a.kind === 'forget' && r.text) setInventory(undefined)
    } catch (e) {
      setInventory(undefined)
      setError(mcpError(e, t))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="mcp-inspection">
      <strong>
        {zh ? '已保存配置 · 检测与权限' : 'Saved configuration · diagnostics and access'}
      </strong>
      <p>
        {zh
          ? '检测会单独连接一次，不会执行工具。变更工具范围需保存并重新启用。'
          : 'A check opens a separate connection without running tools. Save and re-enable to apply tool changes.'}
      </p>
      <div className="extension-actions">
        <button
          type="button"
          className="btn"
          disabled={busy || !server.enabled}
          onClick={() => void inspect({ id, kind: 'inspect' })}
        >
          {zh ? '检测连接' : 'Test connection'}
        </button>
        {server.auth === 'oauth' && (
          <>
            <button
              type="button"
              className="btn"
              disabled={busy || !server.enabled}
              onClick={() => void inspect({ id, kind: 'authorize' })}
            >
              {zh ? '授权' : 'Authorize'}
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy || server.enabled}
              onClick={() => void inspect({ id, kind: 'forget' })}
            >
              {zh ? '停用后清除授权' : 'Clear credentials when disabled'}
            </button>
          </>
        )}
      </div>
      {!server.enabled && (
        <p>{zh ? '请先启用服务，再进行检测。' : 'Enable the server before testing.'}</p>
      )}
      {error && (
        <p role="alert" className="plugin-error">
          {error}
        </p>
      )}
      {inventory && (
        <>
          <p role="status">
            {zh ? '检测成功' : 'Check succeeded'} ·{' '}
            {new Date(inventory.checkedAt).toLocaleTimeString()} · {inventory.version}
          </p>
          <details open>
            <summary>
              {zh ? '工具' : 'Tools'} · {inventory.tools.length}
            </summary>
            {inventory.tools.map((x) => (
              <label key={x.name}>
                <input
                  type="checkbox"
                  checked={!disabled.includes(x.name)}
                  onChange={(e) =>
                    setDisabled(
                      e.target.checked
                        ? disabled.filter((v) => v !== x.name)
                        : [...disabled, x.name]
                    )
                  }
                />{' '}
                {x.name}
                <small>{x.description}</small>
              </label>
            ))}
          </details>
          <details>
            <summary>
              {zh ? '资源与模板' : 'Resources and templates'} ·{' '}
              {inventory.resources.length + inventory.templates.length}
            </summary>
            {inventory.resources.map((x) => (
              <p key={x.ref ?? x.uri}>
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() =>
                    void inspect({ id, kind: 'resource', uri: x.uri, ...(x.ref && { ref: x.ref }) })
                  }
                >
                  {x.name}
                </button>{' '}
                {x.uri}
              </p>
            ))}
            {inventory.templates.map((x) => (
              <p key={x.uriTemplate}>
                {x.name} · {x.uriTemplate}
              </p>
            ))}
          </details>
          <details>
            <summary>
              {zh ? '提示词' : 'Prompts'} · {inventory.prompts.length}
            </summary>
            {inventory.prompts.map((x) => (
              <div key={x.name}>
                {x.arguments?.map((a) => (
                  <label key={a.name}>
                    {a.name}
                    {a.required ? ' *' : ''}
                    <input
                      value={args[x.name + '/' + a.name] ?? ''}
                      onChange={(e) =>
                        setArgs({ ...args, [x.name + '/' + a.name]: e.target.value })
                      }
                    />
                  </label>
                ))}
                <button
                  type="button"
                  className="btn"
                  disabled={
                    busy || x.arguments?.some((a) => a.required && !args[x.name + '/' + a.name])
                  }
                  onClick={() =>
                    void inspect({
                      id,
                      kind: 'prompt',
                      name: x.name,
                      args: Object.fromEntries(
                        (x.arguments ?? []).map((a) => [a.name, args[x.name + '/' + a.name] ?? ''])
                      )
                    })
                  }
                >
                  {x.name}
                </button>
              </div>
            ))}
          </details>
        </>
      )}
      {!!disabled.length && (
        <p>
          {zh ? '已禁用' : 'Disabled'} · {disabled.join(', ')}{' '}
          <button className="btn" type="button" onClick={() => setDisabled([])}>
            {zh ? '全部恢复' : 'Restore all'}
          </button>
        </p>
      )}
      {output && <pre role="status">{output}</pre>}
    </section>
  )
}
