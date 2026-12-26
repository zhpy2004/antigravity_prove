import { useEffect, useRef, useState } from 'react'
import { parseSkills, type AgyPluginInfo, type McpInfo } from '../../../shared/agy-cli-data'
import type { AgyApi } from '../../../shared/ipc-contract'
import { Icon, type IconName } from '../components/Icon'
import type { HostState } from '../host-store'
import { useI18n } from '../i18n'
import { usePlugins } from '../plugins/PluginProvider'
import type { ManagedServer } from '../../../shared/managed-mcp'
import { ManagedMcp } from './ManagedMcp'
import { mcpError } from '../mcp-error'
import { PluginReviewBox, PluginsSection } from './PluginsSection'
import { SkillLibrary } from './SkillLibrary'
import { skillGroup, skillSummary, groups } from './skill-catalog'
import { ExtensionActions, type SkillRow } from './ExtensionActions'
import type { SkillEntry } from '../../../shared/extensions'
import { fileUrlToPath, normalizeAgyPath } from '../../../shared/paths'

const skillPathKey = (path: string): string =>
  normalizeAgyPath(fileUrlToPath(path) ?? path)
    .replaceAll('\\', '/')
    .toLowerCase()
const TABS = ['skills', 'mcp', 'plugins'] as const
export type ExtensionTab = (typeof TABS)[number]
const CORE_TOOLS = 'update_plan · ask_choices · wrap_up'
const icons: Record<ExtensionTab, IconName> = { skills: 'book', mcp: 'server', plugins: 'puzzle' }

function useManagedMcp(
  api: AgyApi,
  refresh: number
): {
  items: ManagedServer[]
  failed: boolean
  reload: () => void
} {
  const [items, setItems] = useState<ManagedServer[]>([])
  const [failed, setFailed] = useState(false)
  const [revision, setRevision] = useState(0)
  useEffect(
    () =>
      api.onHost((event) => {
        if (event.type === 'mcp') setRevision((n) => n + 1)
      }),
    [api]
  )
  useEffect(() => {
    let live = true
    api.managedMcp().then(
      (list) => {
        if (live) {
          setItems(list)
          setFailed(false)
        }
      },
      () => {
        if (live) setFailed(true)
      }
    )
    return () => {
      live = false
    }
  }, [api, refresh, revision])
  return { items, failed, reload: () => setRevision((n) => n + 1) }
}

function Logo({ name }: { name: IconName }): React.JSX.Element {
  return (
    <span className="ext-logo">
      <Icon name={name} size={18} />
    </span>
  )
}

function Empty({
  title,
  hint,
  icon
}: {
  title: string
  hint: string
  icon: IconName
}): React.JSX.Element {
  return (
    <div className="ext-list ext-empty">
      <Logo name={icon} />
      <strong>{title}</strong>
      <p>{hint}</p>
    </div>
  )
}

export function ExtensionsSection({
  commands = [],
  sessionId,
  onUse,
  api,
  host,
  tab,
  onTab
}: {
  api: AgyApi
  sessionId?: string
  commands?: string[]
  onUse?: () => void
  host: HostState
  tab: ExtensionTab
  onTab: (tab: ExtensionTab) => void
}): React.JSX.Element {
  const { t, lang } = useI18n()
  const { cli, refreshCli } = host
  const { infos } = usePlugins()
  const [queries, setQueries] = useState({ skills: '', mcp: '', plugins: '' })
  const [source, setSource] = useState('all')
  const [busy, setBusy] = useState(true)
  const [reloadStatus, setReloadStatus] = useState('')
  const [failed, setFailed] = useState<ExtensionTab[]>([])
  const search = useRef<HTMLInputElement>(null)
  const [refresh, setRefresh] = useState(0)
  useEffect(
    () =>
      api.onHost((event) => {
        if (event.type === 'extensions-changed') setRefresh((n) => n + 1)
      }),
    [api]
  )
  const managed = useManagedMcp(api, refresh)
  const [editor, edit] = useState<ManagedServer | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    void Promise.allSettled(TABS.map((cmd) => refreshCli(cmd, refresh > 0))).then((results) => {
      if (!live) return
      setFailed(TABS.filter((_, i) => results[i].status === 'rejected'))
      setBusy(false)
    })
    return () => {
      live = false
    }
  }, [refreshCli, refresh])

  const [records, setRecords] = useState<SkillEntry[]>([])
  const [catalogFailed, setCatalogFailed] = useState(false)
  const refreshAll = (): void => setRefresh((n) => n + 1)
  useEffect(() => {
    let live = true
    void api.extension({ kind: 'catalog', sessionId }).then(
      (result) => {
        if (live) {
          setRecords(result.skills ?? [])
          setCatalogFailed(false)
        }
      },
      () => {
        if (live) setCatalogFailed(true)
      }
    )
    return () => {
      live = false
    }
  }, [api, sessionId, refresh])
  const reported = cli.skills?.ok ? parseSkills(cli.skills.text, cli.skills.data) : []
  const paths = new Set(records.flatMap((r) => [r.path, ...(r.aliases ?? [])].map(skillPathKey)))
  const skills: SkillRow[] | null =
    records.length || cli.skills?.ok
      ? [
          ...records.map((record) => ({ ...record, record, builtin: record.scope === 'builtin' })),
          ...reported.filter((s) => !s.path || !paths.has(skillPathKey(s.path)))
        ]
      : null
  const servers: McpInfo[] | null = cli.mcp?.ok && Array.isArray(cli.mcp.data) ? cli.mcp.data : null
  const plugins: AgyPluginInfo[] | null =
    cli.plugins?.ok && Array.isArray(cli.plugins.data) ? cli.plugins.data : null
  const counts = {
    skills: skills?.length,
    mcp: servers && servers.length + 1 + managed.items.length,
    plugins: plugins && plugins.length + infos.length
  }
  const labels = { skills: t('skills'), mcp: 'MCP', plugins: t('secPlugins') }
  const placeholder = { skills: t('skillSearch'), mcp: t('mcpSearch'), plugins: t('pluginSearch') }[
    tab
  ]
  const result = cli[tab]
  const unavailable = failed.includes(tab) || (result && counts[tab] == null)
  const status = unavailable
    ? result && !result.ok && result.reason === 'logged-out'
      ? t('loggedOutBody')
      : t('queryFailed')
    : !result && !(tab === 'skills' && records.length)
      ? t('extLoading')
      : null
  const query = queries[tab].trim().toLowerCase()
  const matches = (...parts: (string | undefined)[]): boolean =>
    parts.some((part) => part?.toLowerCase().includes(query))
  const visibleSkills = skills?.filter(
    (s) =>
      matches(
        s.name,
        s.description,
        skillSummary(s),
        s.record?.plugin,
        s.path,
        ...(s.record?.aliases ?? [])
      ) &&
      (source === 'all' || (source === 'custom' && s.builtin === false) || skillGroup(s) === source)
  )
  const showHost = matches('agyhost', CORE_TOOLS, t('hostMcpNote'))
  const local = managed.items.filter((s) => matches(s.id, s.command, s.transport ?? 'stdio'))
  const visibleServers = servers?.filter((s) => matches(s.name, s.type))
  const desktop = infos.filter((p) => matches(p.name[lang], p.description[lang], p.id))
  const native = plugins?.filter((p) =>
    matches(p.name, p.description, p.source, ...(p.skills ?? []), ...(p.mcpServers ?? []))
  )
  const miss = (
    <div className="ext-list ext-empty">
      <strong role="status">{t('noExtensionsMatch')}</strong>
      <p>
        <button
          className="btn"
          onClick={() => {
            setQueries({ ...queries, [tab]: '' })
            if (tab === 'skills') setSource('all')
            search.current?.focus()
          }}
        >
          {t('clearExtensionFilters')}
        </button>
      </p>
    </div>
  )
  const unavailableNote = status && (
    <p role="status" className="ext-notice">
      {status}
    </p>
  )
  return (
    <div className="settings-section extensions">
      <div className="settings-section-head">
        <h2>{t('secExtensions')}</h2>
        {sessionId && (
          <button
            className="btn"
            disabled={busy || host.agent.info?.canLoadSession === false}
            onClick={() => {
              setBusy(true)
              setReloadStatus('')
              void api.extension({ kind: 'reload', sessionId }).then(
                (r) => {
                  setReloadStatus(
                    r.reload === 'deferred'
                      ? t('featureDeferred')
                      : lang === 'zh'
                        ? '当前会话已重新加载。'
                        : 'Current session reloaded.'
                  )
                  refreshAll()
                },
                (e) => {
                  setBusy(false)
                  setReloadStatus(mcpError(e, t))
                }
              )
            }}
          >
            {lang === 'zh' ? '重载当前会话' : 'Reload current session'}
          </button>
        )}
        <button
          className="btn"
          disabled={busy}
          onClick={() => {
            setBusy(true)
            setRefresh((n) => n + 1)
          }}
        >
          <Icon name="refresh" size={15} />
          {busy ? t('extLoading') : t('refresh')}
        </button>
      </div>
      {reloadStatus && (
        <p role="status" className="ext-notice">
          {reloadStatus}
        </p>
      )}
      <div className="ext-tabs" role="tablist" aria-label={t('secExtensions')}>
        {TABS.map((id, i) => (
          <button
            key={id}
            id={'ext-' + id}
            role="tab"
            aria-label={labels[id]}
            aria-selected={tab === id}
            aria-controls="ext-panel"
            tabIndex={tab === id ? 0 : -1}
            onClick={() => onTab(id)}
            onKeyDown={(e) => {
              const next = {
                ArrowRight: (i + 1) % TABS.length,
                ArrowLeft: (i + TABS.length - 1) % TABS.length,
                Home: 0,
                End: TABS.length - 1
              }[e.key]
              if (next === undefined) return
              e.preventDefault()
              onTab(TABS[next])
              document.getElementById('ext-' + TABS[next])?.focus()
            }}
          >
            <Icon name={icons[id]} />
            {labels[id]}
            <small>{counts[id] ?? '—'}</small>
          </button>
        ))}
      </div>
      <div role="tabpanel" id="ext-panel" aria-labelledby={'ext-' + tab}>
        <div className="ext-toolbar">
          <label>
            <Icon name="search" />
            <input
              ref={search}
              type="search"
              aria-label={placeholder}
              placeholder={placeholder}
              value={queries[tab]}
              onChange={(e) => setQueries({ ...queries, [tab]: e.target.value })}
            />
          </label>
          {tab === 'mcp' && (
            <button
              type="button"
              className="btn primary"
              disabled={managed.failed}
              onClick={() => edit(null)}
            >
              {t('appMcpAdd')}
            </button>
          )}
          {tab === 'skills' && (
            <select
              aria-label={t('skillSource')}
              value={source}
              onChange={(e) => setSource(e.target.value)}
            >
              <option value="all">{t('allSources')}</option>
              <option value="custom">{t('skillCustom')}</option>
              {Object.entries(groups).map(([id, label]) => (
                <option key={id} value={id}>
                  {label[lang === 'zh' ? 0 : 1]}
                </option>
              ))}
            </select>
          )}
          {tab !== 'mcp' && (
            <ExtensionActions
              key={tab}
              api={api}
              sessionId={sessionId}
              refresh={refreshAll}
              tab={tab}
            />
          )}
        </div>
        {tab === 'skills' && catalogFailed && (
          <p role="alert" className="plugin-error">
            {lang === 'zh' ? '部分技能目录无法读取。' : 'Some skill folders could not be read.'}
          </p>
        )}
        {tab === 'skills' && (
          <>
            {unavailableNote}
            {visibleSkills &&
              (visibleSkills.length ? (
                <SkillLibrary
                  rows={visibleSkills}
                  all={skills ?? []}
                  sessionId={sessionId}
                  api={api}
                  commands={commands}
                  plugins={plugins}
                  onUse={onUse}
                  refresh={refreshAll}
                  reveal={!!query || source === 'internal'}
                />
              ) : skills?.length ? (
                miss
              ) : (
                <p className="ext-notice">{t('emptySkills')}</p>
              ))}
          </>
        )}
        {tab === 'mcp' && (
          <>
            <ManagedMcp
              api={api}
              servers={local}
              failed={managed.failed}
              reload={managed.reload}
              query={query}
              editing={editor}
              edit={edit}
            />
            {showHost && (
              <>
                <h3>{t('desktopMcp')} · 1</h3>
                <details className="ext-list" open>
                  <summary>
                    <Logo name="server" />
                    <div className="ext-copy">
                      <strong>agyhost</strong>
                      <p>{t('hostMcpNote')}</p>
                    </div>
                    <span>{t('perSession')}</span>
                    <Icon name="chevronRight" />
                  </summary>
                  <div className="ext-details">
                    <p>{t('baseTools')}</p>
                    <code>{CORE_TOOLS}</code>
                  </div>
                </details>
              </>
            )}
            {(!query || status || !!visibleServers?.length) && (
              <>
                <h3>
                  {t('managedMcp')} · {visibleServers?.length ?? '—'}
                </h3>
                {unavailableNote}
                {visibleServers &&
                  (visibleServers.length ? (
                    <ul className="ext-list">
                      {visibleServers.map((s) => (
                        <li className="ext-row" key={s.name}>
                          <Logo name="server" />
                          <div className="ext-copy">
                            <strong>{s.name}</strong>
                            <p>
                              {[
                                s.type,
                                ...(plugins ?? [])
                                  .filter((p) => p.mcpServers?.includes(s.name))
                                  .map((p) => p.name)
                              ].join(' · ')}
                            </p>
                          </div>
                          <span>{t(s.enabled ? 'pluginEnabled' : 'pluginDisabled')}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    !query && (
                      <Empty title={t('emptyMcp')} hint={t('emptyMcpHint')} icon="terminal" />
                    )
                  ))}
              </>
            )}
            <p className="ext-notice">{t('mcpNote')}</p>
            {!showHost && !local.length && !visibleServers?.length && !status && miss}
          </>
        )}
        {tab === 'plugins' && (
          <>
            {(!query || desktop.length > 0) && (
              <>
                <h3>
                  {t('desktopPlugins')} · {desktop.length}
                </h3>
                <PluginsSection api={api} items={desktop} />
              </>
            )}
            {(!query || status || !!native?.length) && (
              <>
                <h3>
                  {t('agyPlugins')} · {native?.length ?? '—'}
                </h3>
                {unavailableNote}
                {native &&
                  (native.length ? (
                    <ul className="ext-list">
                      {native.map((p, i) => (
                        <li className="ext-row" key={p.name + i}>
                          <Logo name="puzzle" />
                          <div className="ext-copy">
                            <strong>{p.name}</strong> {p.version && <span>{p.version}</span>}
                            <p>{p.description}</p>
                            {p.needsReview && <PluginReviewBox name={p.name} />}
                            {p.source && <p>{p.source}</p>}
                            {(['skills', 'mcpServers', 'agents', 'rules', 'hooks'] as const).map(
                              (k) =>
                                p[k]?.length ? (
                                  <p key={k}>
                                    {k === 'skills' ? t('skills') : k === 'mcpServers' ? 'MCP' : k}{' '}
                                    · {p[k]?.join(', ')}
                                  </p>
                                ) : null
                            )}
                            <ExtensionActions api={api} plugin={p} refresh={refreshAll} />
                          </div>
                          <span>{t(p.enabled ? 'pluginEnabled' : 'pluginDisabled')}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    !query && (
                      <Empty title={t('emptyAgyPlugins')} hint={t('emptyAgyHint')} icon="puzzle" />
                    )
                  ))}
              </>
            )}
            {query && !desktop.length && !native?.length && !status && miss}
          </>
        )}
      </div>
    </div>
  )
}
