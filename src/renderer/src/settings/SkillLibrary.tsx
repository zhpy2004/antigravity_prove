import type { AgyApi } from '../../../shared/ipc-contract'
import type { AgyPluginInfo } from '../../../shared/agy-cli-data'
import { groups, skillGroup, skillSummary, folderId } from './skill-catalog'
import { ExtensionActions, type SkillRow } from './ExtensionActions'
import { useI18n } from '../i18n'
import { Icon } from '../components/Icon'
import './skills.css'

type Group = keyof typeof groups

export function SkillLibrary({
  rows,
  all,
  sessionId,
  api,
  plugins,
  commands,
  onUse,
  refresh,
  reveal
}: {
  rows: SkillRow[]
  all: SkillRow[]
  sessionId?: string
  api: AgyApi
  plugins: AgyPluginInfo[] | null
  commands: string[]
  onUse?: () => void
  refresh: () => void
  reveal: boolean
}): React.JSX.Element {
  const { lang, t } = useI18n()
  const zh = lang === 'zh'
  const duplicates = new Set<string>()
  const seen = new Set<string>()
  for (const s of all) {
    if (seen.has(s.name)) duplicates.add(s.name)
    seen.add(s.name)
  }
  return (
    <div role="list" aria-label={t('skills')} className="skill-library">
      {(Object.keys(groups) as Group[]).map((key) => {
        const items = rows.filter((s) => skillGroup(s) === key)
        if (!items.length) return null
        const label = groups[key][zh ? 0 : 1] + ' · ' + items.length
        const list = (
          <ul className="ext-list" role="presentation">
            {items.map((s, index) => {
              const r = s.record
              const disabled =
                r?.enabled === false || plugins?.some((p) => r?.plugin === p.name && !p.enabled)
              const duplicate = duplicates.has(s.name)
              const native =
                !!r && r.slashInvocable !== false && !duplicate && commands.includes(s.name)
              const description = zh ? skillSummary(s) : s.description
              const status = [
                r?.plugin,
                duplicate && folderId(s) !== s.name ? folderId(s) : undefined,
                r?.issue ? (zh ? '格式异常' : 'Invalid') : undefined,
                disabled ? t('pluginDisabled') : undefined
              ]
                .filter(Boolean)
                .join(' · ')
              return (
                <li role="listitem" key={s.path ?? s.name + index}>
                  <details>
                    <summary>
                      <span className="ext-logo">
                        <Icon name={s.builtin ? 'book' : 'folder'} size={18} />
                      </span>
                      <div className="ext-copy">
                        <strong>{s.name}</strong>
                        <p title={description === s.description ? undefined : s.description}>
                          {description}
                        </p>
                      </div>
                      {status && <span>{status}</span>}
                      <Icon name="chevronRight" />
                    </summary>
                    <div className="ext-details">
                      {key === 'shared' && (
                        <p>
                          {zh
                            ? '多个应用共用这份技能。此处只读，修改请使用原安装工具。'
                            : 'Shared by multiple applications. Read-only here. Use the original installer to make changes.'}
                        </p>
                      )}
                      {key === 'internal' ? (
                        <p>
                          {zh
                            ? '由系统按角色调用，不提供手动入口。'
                            : 'Role-specific system helper. No manual command.'}
                        </p>
                      ) : (
                        !disabled &&
                        !r?.issue && (
                          <>
                            {s.modelInvocable !== undefined && (
                              <p>
                                {s.modelInvocable ? t('autoInvoke') : t('manualInvoke')}
                                {native
                                  ? ' · /' + s.name
                                  : r?.slashInvocable === false
                                    ? zh
                                      ? ' · 无斜杠命令'
                                      : ' · No slash command'
                                    : r && sessionId
                                      ? zh
                                        ? ' · 按文件指定'
                                        : ' · Use by file'
                                      : ''}
                              </p>
                            )}
                            {s.name === 'swarm' && s.builtin && (
                              <p>
                                {zh
                                  ? '预览功能，可能消耗较多额度。'
                                  : 'Preview feature. May use significant quota.'}
                              </p>
                            )}
                          </>
                        )
                      )}
                      {s.path && <code>{s.path}</code>}
                      {r?.aliases?.map((a) => (
                        <code key={a}>
                          {zh ? '关联路径　' : 'Alias: '}
                          {a}
                        </code>
                      ))}
                      {r && (
                        <ExtensionActions
                          api={api}
                          sessionId={sessionId}
                          skill={{ ...r, enabled: !disabled }}
                          nativeCommand={native}
                          onUse={onUse}
                          refresh={refresh}
                        />
                      )}
                    </div>
                  </details>
                </li>
              )
            })}
          </ul>
        )
        return key === 'internal' ? (
          <details key={key + String(reveal)} className="skill-system" open={reveal}>
            <summary>
              {label}
              <Icon name="chevronRight" />
            </summary>
            {list}
          </details>
        ) : (
          <section key={key}>
            <h3>{label}</h3>
            {list}
          </section>
        )
      })}
    </div>
  )
}
