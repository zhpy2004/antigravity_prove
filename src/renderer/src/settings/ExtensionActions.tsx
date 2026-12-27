import { skillDraft } from './skill-catalog'
import { useEffect, useRef, useState } from 'react'
import type { AgyApi } from '../../../shared/ipc-contract'
import { SAFE_PLUGIN_NAME, type AgyPluginInfo } from '../../../shared/agy-cli-data'
import type {
  ExtensionAction,
  Scope,
  SkillEntry,
  SkillDetail,
  PluginOperation
} from '../../../shared/extensions'
import { useI18n } from '../i18n'
import { readDraft, writeDraft } from '../drafts'

type Panel = 'create' | 'read' | 'edit' | 'plugin' | 'importSkill'
export interface SkillRow {
  record?: SkillEntry
  name: string
  description: string
  path?: string
  builtin?: boolean
  modelInvocable?: boolean
}
export function ExtensionActions({
  api,
  sessionId,
  refresh,
  skill,
  nativeCommand,
  plugin,
  tab,
  onUse
}: {
  api: AgyApi
  sessionId?: string
  refresh: () => void
  nativeCommand?: boolean
  skill?: SkillEntry
  plugin?: AgyPluginInfo
  tab?: 'skills' | 'plugins'
  onUse?: () => void
}): React.JSX.Element {
  const { lang } = useI18n()
  const zh = lang === 'zh'
  const [panel, setPanel] = useState<Panel>()
  const [scope, setScope] = useState<Scope>(sessionId ? 'project' : 'personal')
  const [op, setOp] = useState<PluginOperation>('install')
  const [target, setTarget] = useState('')
  const [file, setFile] = useState('SKILL.md')
  const [detail, setDetail] = useState<SkillDetail>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (panel && !dialog.current?.open) dialog.current?.showModal()
  }, [panel])
  const close = (): void => {
    dialog.current?.close()
    setPanel(undefined)
    setDetail(undefined)
    setError('')
    setFile('SKILL.md')
  }
  const run = async (action: Exclude<ExtensionAction, { kind: 'reload' }>): Promise<void> => {
    setBusy(true)
    setError('')
    setNote('')
    try {
      const result = await api.extension({ ...action, sessionId })
      if (result.cancelled) return
      if (action.kind === 'read' && result.detail) {
        setDetail(result.detail)
        setFile(action.file ?? 'SKILL.md')
        return
      }
      if (result.summary) {
        setNote((zh ? '校验通过 · ' : 'Validated · ') + result.summary)
        return
      }
      close()
      refresh()
      setNote(
        zh
          ? '已保存。已有会话可能需要重新加载。'
          : 'Saved. Existing sessions may need to be reloaded.'
      )
    } catch (e) {
      const msg = String(e)
      const reviewMatch =
        /EXT_PLUGIN_REVIEW(?::\s*agy plugins review ([a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}|<name>))?/.exec(
          msg
        )
      setError(
        msg.includes('EXT_EXISTS')
          ? zh
            ? '目标已存在，不会覆盖。'
            : 'Destination exists. Nothing was overwritten.'
          : msg.includes('EXT_STALE')
            ? zh
              ? '文件已被修改，请重新打开。'
              : 'File changed. Reopen it.'
            : reviewMatch
              ? (() => {
                  const fallback =
                    plugin?.name && SAFE_PLUGIN_NAME.test(plugin.name) ? plugin.name : '<name>'
                  const cmdName = reviewMatch[1] ?? fallback
                  return zh
                    ? `插件包含待审查钩子，请先在终端运行：agy plugins review ${cmdName}`
                    : `This plugin has hooks awaiting review. Run: agy plugins review ${cmdName}`
                })()
              : msg.includes('EXT_PLUGIN')
                ? zh
                  ? 'agy 操作失败，请检查来源、清单和网络。'
                  : 'agy could not complete the operation. Check the source, manifest and network.'
                : msg.includes('EXT_BUSY')
                  ? zh
                    ? '正在处理其他变更。'
                    : 'Another change is in progress.'
                  : zh
                    ? '无法操作。检查目录、权限和 SKILL.md 的名称与描述。'
                    : 'Check the folder, permissions, and SKILL.md name and description.'
      )
    } finally {
      setBusy(false)
    }
  }
  const open = (next: Panel): void => {
    setNote('')
    setError('')
    setPanel(next)
    if (skill && (next === 'read' || next === 'edit')) void run({ kind: 'read', key: skill.key })
  }
  const pluginRun = (operation: PluginOperation): void => {
    if (plugin) void run({ kind: 'plugin', op: operation, target: plugin.name })
  }
  const status = (
    <>
      {error && (
        <p role="alert" className="plugin-error">
          {error}
        </p>
      )}
      {note && (
        <p role="status" className="ext-notice">
          {note}
        </p>
      )}
    </>
  )
  const title =
    panel === 'create'
      ? zh
        ? '新建技能'
        : 'Create skill'
      : panel === 'importSkill'
        ? zh
          ? '导入技能'
          : 'Import skill'
        : panel === 'plugin'
          ? zh
            ? '管理 agy 插件'
            : 'Manage agy plugins'
          : (skill?.name ?? '')
  return (
    <div className="extension-actions">
      {tab === 'skills' && (
        <>
          <button className="btn" onClick={() => open('create')}>
            {zh ? '新建' : 'Create'}
          </button>
          <button className="btn primary" onClick={() => open('importSkill')}>
            {zh ? '导入技能' : 'Import skill'}
          </button>
        </>
      )}
      {tab === 'plugins' && (
        <button className="btn primary" onClick={() => open('plugin')}>
          {zh ? '安装插件' : 'Install plugin'}
        </button>
      )}
      {skill && (
        <>
          <button className="btn" disabled={busy} onClick={() => open('read')}>
            {zh ? '正文与资源' : 'Instructions & files'}
          </button>
          {sessionId && skill.enabled && !skill.issue && skill.slashInvocable !== false && (
            <button
              className="btn"
              onClick={() => {
                const old = readDraft(sessionId)
                const prompt = skillDraft(skill, !!nativeCommand, zh)
                writeDraft(sessionId, prompt + old)
                onUse?.()
              }}
            >
              {zh ? '插入当前草稿' : 'Insert into draft'}
            </button>
          )}
          {!skill.shared && (skill.scope === 'personal' || skill.scope === 'project') && (
            <>
              <button className="btn" disabled={busy} onClick={() => open('edit')}>
                {zh ? '编辑' : 'Edit'}
              </button>
              <button
                className="btn"
                disabled={busy}
                onClick={() => void run({ kind: 'toggle', key: skill.key })}
              >
                {skill.enabled ? (zh ? '停用' : 'Disable') : zh ? '启用' : 'Enable'}
              </button>
              <button
                className="btn danger"
                disabled={busy}
                onClick={() => void run({ kind: 'remove', key: skill.key })}
              >
                {zh ? '移到回收站' : 'Move to trash'}
              </button>
            </>
          )}
        </>
      )}
      {plugin && (
        <>
          <button
            className="btn"
            disabled={busy}
            onClick={() => pluginRun(plugin.enabled ? 'disable' : 'enable')}
          >
            {plugin.enabled ? (zh ? '停用' : 'Disable') : zh ? '启用' : 'Enable'}
          </button>
          <button className="btn danger" disabled={busy} onClick={() => pluginRun('uninstall')}>
            {zh ? '卸载' : 'Uninstall'}
          </button>
        </>
      )}
      {!panel && status}
      {panel && (
        <dialog
          className="mcp-form extension-dialog"
          aria-label={title}
          ref={dialog}
          onCancel={(e) => {
            e.preventDefault()
            if (!busy) close()
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') e.stopPropagation()
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (busy) return
              const text = String(new FormData(e.currentTarget).get('content') ?? '')
              if (panel === 'create') void run({ kind: 'create', scope, text })
              if (panel === 'edit' && skill && detail)
                void run({ kind: 'edit', key: skill.key, revision: detail.revision, text })
              if (panel === 'importSkill') void run({ kind: 'importSkill', scope })
              if (panel === 'plugin') void run({ kind: 'plugin', op, target: target.trim() })
            }}
          >
            <h2>{title}</h2>
            {(panel === 'create' || panel === 'importSkill') && (
              <label>
                {zh ? '作用范围' : 'Scope'}
                <select value={scope} onChange={(e) => setScope(e.target.value as Scope)}>
                  <option value="personal">{zh ? '个人' : 'Personal'}</option>
                  {sessionId && (
                    <option value="project">{zh ? '当前项目' : 'Current project'}</option>
                  )}
                </select>
              </label>
            )}
            {panel === 'importSkill' && (
              <p>
                {zh
                  ? '选择包含 SKILL.md 的目录。将复制附属文件，不会执行脚本。'
                  : 'Choose a folder containing SKILL.md. Supporting files are copied without running scripts.'}
              </p>
            )}
            {(panel === 'create' || (panel === 'edit' && detail)) && (
              <label>
                SKILL.md
                <textarea
                  name="content"
                  rows={12}
                  required
                  spellCheck={false}
                  defaultValue={detail?.text ?? '---\nname: my-skill\ndescription: \n---\n\n'}
                />
              </label>
            )}
            {panel === 'read' && detail && skill && (
              <>
                <label>
                  {zh ? '文件' : 'File'}
                  <select
                    value={file}
                    disabled={busy}
                    onChange={(e) =>
                      void run({ kind: 'read', key: skill.key, file: e.target.value })
                    }
                  >
                    {detail.files.map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                </label>
                <pre>{detail.text}</pre>
              </>
            )}
            {panel === 'plugin' && (
              <>
                <label>
                  {zh ? '操作' : 'Action'}
                  <select
                    value={op}
                    onChange={(e) => {
                      setOp(e.target.value as PluginOperation)
                      setNote('')
                      setTarget('')
                    }}
                  >
                    <option value="install">{zh ? '安装' : 'Install'}</option>
                    <option value="validate">{zh ? '校验' : 'Validate'}</option>
                    <option value="import">{zh ? '导入' : 'Import'}</option>
                  </select>
                </label>
                <label>
                  {op === 'import'
                    ? zh
                      ? '来源 · gemini、claude 或本地目录'
                      : 'Source · gemini, claude or directory'
                    : zh
                      ? '本地目录、HTTPS 地址或市场标识'
                      : 'Local folder, HTTPS URL or marketplace ID'}
                  <input
                    required
                    value={target}
                    onChange={(e) => {
                      setTarget(e.target.value)
                      setNote('')
                    }}
                  />
                </label>
                <button
                  className="btn"
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void api.pickFolder().then((path) => {
                      if (path) setTarget(path)
                    })
                  }
                >
                  {zh ? '选择目录' : 'Choose folder'}
                </button>
                <p>
                  {zh
                    ? '仅安装可信来源。插件可能添加工具、技能和自动执行的钩子。'
                    : 'Use trusted sources only. Plugins may add tools, skills and automatic hooks.'}
                </p>
              </>
            )}
            {status}
            <footer>
              <button className="btn" type="button" onClick={close} disabled={busy}>
                {zh ? '关闭' : 'Close'}
              </button>
              {panel !== 'read' && (
                <button
                  className="btn primary"
                  type="submit"
                  disabled={busy || (panel === 'edit' && !detail)}
                >
                  {busy
                    ? '…'
                    : panel === 'importSkill'
                      ? zh
                        ? '选择目录'
                        : 'Choose folder'
                      : zh
                        ? '继续'
                        : 'Continue'}
                </button>
              )}
            </footer>
          </form>
        </dialog>
      )}
    </div>
  )
}
