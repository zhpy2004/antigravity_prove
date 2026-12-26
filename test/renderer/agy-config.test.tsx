import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { I18nProvider } from '../../src/renderer/src/I18nProvider'
import { AboutSection } from '../../src/renderer/src/settings/AboutSection'
import { AgyConfigSection } from '../../src/renderer/src/settings/AgyConfigSection'
import type { HostState } from '../../src/renderer/src/host-store'
import type { AgyCliCommand, AgyCliResult } from '../../src/shared/agy-cli-data'
import { DEFAULT_SETTINGS } from '../../src/shared/app-settings'
import { fakeApi, fx } from './helpers'

const okFrom = (command: AgyCliCommand): AgyCliResult => {
  const f = fx(`agy-cli/${command}.json`)
  return { ok: true, command, data: f.command.data, text: f.response, fetchedAt: 1 }
}
const hostWith = (cli: HostState['cli']): HostState => ({
  settings: DEFAULT_SETTINGS,
  loaded: true,
  updateSettings: vi.fn(async () => {}),
  agent: {
    info: {
      name: 'Antigravity ACP Server',
      version: '1.5.9',
      authMethods: [],
      promptCapabilities: { image: true, embeddedContext: true },
      canLogout: true
    },
    loggedOut: false
  },
  cli,
  refreshCli: vi.fn(async () => {})
})
const ALL = {
  config: okFrom('config'),
  permissions: okFrom('permissions'),
  hooks: okFrom('hooks')
}

test('asks agy for its config, permission scopes, hooks together', () => {
  const host = hostWith({})
  render(<AgyConfigSection host={host} />)
  for (const c of ['config', 'permissions', 'hooks'])
    expect(host.refreshCli).toHaveBeenCalledWith(c, false)
})

test("agy's settings are shown read-only, known keys explained", () => {
  render(<AgyConfigSection host={hostWith(ALL)} />)
  expect(screen.getByText(/only shows agy's own settings/)).toBeInTheDocument()
  const table = screen.getByRole('table', { name: 'agy settings' })
  const row = within(table).getByText('Tool approvals').closest('tr')!
  expect(row).toHaveTextContent('request-review')
  expect(row).toHaveTextContent(/asks before running tools/)
  expect(within(table).getByText('altScreenMode')).toBeInTheDocument()
  expect(within(table).getByText('Trusted folders').closest('tr')).toHaveTextContent(
    'E:\\sample-workflow'
  )
  expect(screen.queryAllByRole('textbox')).toEqual([])
  expect(screen.queryAllByRole('combobox')).toEqual([])
  expect(screen.queryAllByRole('checkbox')).toEqual([])
})

test('permission scopes, hooks', () => {
  render(<AgyConfigSection host={hostWith(ALL)} />)
  expect(screen.getByText('project, shared, global')).toBeInTheDocument()
  expect(screen.getByText('No hooks')).toBeInTheDocument()
  expect(screen.queryByText('Skills')).toBeNull()
})

test('about: app version, agy version and path, and agy changelog on request', async () => {
  const api = fakeApi()
  api.agyChangelog.mockResolvedValue('· first line\n· second line\n')
  render(<AboutSection api={api} host={hostWith({})} />)
  expect(await screen.findByText('0.1.0')).toBeInTheDocument()
  expect(screen.getByText('1.5.9')).toBeInTheDocument()
  expect(screen.getByText('C:\\agy.exe')).toBeInTheDocument()
  expect(api.agyChangelog).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: 'Show agy changelog' }))
  expect(await screen.findByText(/second line/)).toBeInTheDocument()
})

test('about refreshes appInfo when host.agent.info changes after reload', async () => {
  const api = fakeApi()
  api.appInfo
    .mockResolvedValueOnce({ appVersion: '1.6.0', agyPath: 'C:\\old\\agy.exe' })
    .mockResolvedValueOnce({ appVersion: '1.6.0', agyPath: 'C:\\new\\agy.exe' })
  const firstHost = hostWith({})
  const { rerender } = render(<AboutSection api={api} host={firstHost} />)
  expect(await screen.findByText('C:\\old\\agy.exe')).toBeInTheDocument()
  expect(screen.getByText('1.5.9')).toBeInTheDocument()
  expect(screen.queryAllByRole('textbox')).toEqual([])

  const reloadedHost: HostState = {
    ...firstHost,
    agent: {
      ...firstHost.agent,
      info: {
        ...firstHost.agent.info!,
        version: '1.6.1'
      }
    }
  }
  rerender(<AboutSection api={api} host={reloadedHost} />)
  expect(await screen.findByText('C:\\new\\agy.exe')).toBeInTheDocument()
  expect(screen.getByText('1.6.1')).toBeInTheDocument()
  expect(api.appInfo).toHaveBeenCalledTimes(2)
})

test('recognizes and labels 1.6.2/1.6.3 agy config keys and request-review value in EN and ZH', () => {
  const configRes: AgyCliResult = {
    ok: true,
    command: 'config',
    data: {
      config: {
        toolPermission: 'request-review',
        sharedServer: true,
        agentViewOnStart: true,
        hideActiveItems: false,
        pickerGrouping: 'project',
        verbosity: 'medium',
        contextWindow: '200K',
        altScreenMode: 'default'
      }
    },
    text: '',
    fetchedAt: 1
  }
  const { unmount } = render(<AgyConfigSection host={hostWith({ config: configRes })} />)
  const table = screen.getByRole('table', { name: 'agy settings' })
  expect(within(table).getByText('Tool approvals').closest('tr')).toHaveTextContent(
    /request-review.*Request review/
  )
  expect(within(table).getByText('Shared server').closest('tr')).toHaveTextContent('true')
  expect(within(table).getByText('Agent view on start').closest('tr')).toHaveTextContent('true')
  expect(within(table).getByText('Hide active items').closest('tr')).toHaveTextContent('false')
  expect(within(table).getByText('Picker grouping').closest('tr')).toHaveTextContent('project')
  expect(within(table).getByText('Output verbosity').closest('tr')).toHaveTextContent('medium')
  expect(within(table).getByText('Context window override').closest('tr')).toHaveTextContent('200K')
  expect(within(table).getByText('altScreenMode')).toBeInTheDocument()
  unmount()

  render(
    <I18nProvider initial="zh">
      <AgyConfigSection host={hostWith({ config: configRes })} />
    </I18nProvider>
  )
  const zhTable = screen.getByRole('table', { name: 'agy 配置' })
  expect(within(zhTable).getByText('工具审批').closest('tr')).toHaveTextContent(
    /request-review.*请求审阅/
  )
  expect(within(zhTable).getByText('共享服务').closest('tr')).toHaveTextContent('true')
  expect(within(zhTable).getByText('启动时进入代理视图').closest('tr')).toHaveTextContent('true')
  expect(within(zhTable).getByText('隐藏活动项').closest('tr')).toHaveTextContent('false')
  expect(within(zhTable).getByText('选择器分组').closest('tr')).toHaveTextContent('project')
})
