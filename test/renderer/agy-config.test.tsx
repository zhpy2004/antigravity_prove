import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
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
