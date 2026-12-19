import { act, render, screen, waitFor } from '@testing-library/react'
import { useHost } from '../../src/renderer/src/host-store'
import { DEFAULT_SETTINGS } from '../../src/shared/app-settings'
import type { HostBroadcast } from '../../src/shared/ipc-contract'
import { fakeApi } from './helpers'

function Probe({ api }: { api: ReturnType<typeof fakeApi> }): React.JSX.Element {
  const h = useHost(api)
  return (
    <div>
      <span data-testid="lang">{h.settings.lang}</span>
      <span data-testid="loaded">{String(h.loaded)}</span>
      <span data-testid="logged">{String(h.agent.loggedOut)}</span>
      <span data-testid="usage">{h.cli.usage?.ok ? 'usage-ok' : 'none'}</span>
      <span data-testid="catalog">
        {h.catalog?.configOptions.map((o) => o.id).join(',') ?? 'empty'}
      </span>
      <span data-testid="upgrade">{h.upgrade?.availableVersion ?? 'none'}</span>
      <span data-testid="notice">{h.versionNotice?.version ?? 'none'}</span>
    </div>
  )
}

test('loads settings and agent state, then follows host broadcasts', async () => {
  const api = fakeApi()
  let push: (e: HostBroadcast) => void = () => {}
  api.onHost.mockImplementation((cb: (e: HostBroadcast) => void) => {
    push = cb
    return () => {}
  })
  render(<Probe api={api} />)
  await waitFor(() => expect(screen.getByTestId('loaded')).toHaveTextContent('true'))
  expect(api.getSettings).toHaveBeenCalled()
  expect(api.agentInfo).toHaveBeenCalled()
  act(() => push({ type: 'settings', settings: { ...DEFAULT_SETTINGS, lang: 'zh' } }))
  expect(screen.getByTestId('lang')).toHaveTextContent('zh')
  act(() => push({ type: 'agent', info: null, loggedOut: true }))
  expect(screen.getByTestId('logged')).toHaveTextContent('true')
  act(() =>
    push({
      type: 'cli',
      result: { ok: true, command: 'usage', data: {}, text: '', fetchedAt: 1 }
    })
  )
  expect(screen.getByTestId('usage')).toHaveTextContent('usage-ok')
  act(() =>
    push({
      type: 'catalog',
      catalog: {
        configOptions: [{ id: 'model', name: 'Model', currentValue: 'm1', options: [] }],
        fetchedAt: 2
      }
    })
  )
  expect(screen.getByTestId('catalog')).toHaveTextContent('model')
  act(() =>
    push({
      type: 'upgrade',
      upgrade: {
        currentVersion: '1.6.0',
        availableVersion: '1.6.1',
        availablePath: 'C:\\new\\agy.exe'
      }
    })
  )
  expect(screen.getByTestId('upgrade')).toHaveTextContent('1.6.1')
  act(() =>
    push({
      type: 'version-notice',
      notice: { version: '1.6.1', previousVersion: '1.6.0' }
    })
  )
  expect(screen.getByTestId('notice')).toHaveTextContent('1.6.1')
})

test('hydrates upgrade and version notice state on load via agyUpgradeState()', async () => {
  const api = fakeApi()
  api.agyUpgradeState.mockResolvedValue({
    upgrade: {
      currentVersion: '1.6.0',
      availableVersion: '1.6.2',
      availablePath: 'C:\\new\\agy.exe'
    },
    versionNotice: { version: '1.6.2', previousVersion: '1.6.0' }
  })
  render(<Probe api={api} />)
  await waitFor(() => expect(screen.getByTestId('upgrade')).toHaveTextContent('1.6.2'))
  expect(screen.getByTestId('notice')).toHaveTextContent('1.6.2')
  expect(api.agyUpgradeState).toHaveBeenCalledTimes(1)
})

test('hydrates runtime catalog on load via runtimeCatalog()', async () => {
  const api = fakeApi()
  api.runtimeCatalog.mockResolvedValue({
    configOptions: [{ id: 'mode', name: 'Mode', currentValue: 'default', options: [] }],
    fetchedAt: 10
  })
  render(<Probe api={api} />)
  await waitFor(() => expect(screen.getByTestId('catalog')).toHaveTextContent('mode'))
  expect(api.runtimeCatalog).toHaveBeenCalledTimes(1)
})

test('old localStorage choices move into the settings file once', async () => {
  localStorage.setItem('ui.lang', 'zh')
  localStorage.setItem('welcome.config', JSON.stringify({ model: 'gemini-3.8-flash', x: 1 }))
  const api = fakeApi()
  render(<Probe api={api} />)
  await waitFor(() =>
    expect(api.updateSettings).toHaveBeenCalledWith({
      lang: 'zh',
      newSession: { model: 'gemini-3.8-flash' }
    })
  )
  await waitFor(() => expect(screen.getByTestId('lang')).toHaveTextContent('zh'))
  expect(localStorage.getItem('ui.lang')).toBeNull()
  expect(localStorage.getItem('welcome.config')).toBeNull()
})

test('quota is asked for once on load (served from the main-process cache)', async () => {
  const api = fakeApi()
  api.agyCli.mockResolvedValue({ ok: true, command: 'usage', data: {}, text: '', fetchedAt: 1 })
  render(<Probe api={api} />)
  await waitFor(() => expect(screen.getByTestId('usage')).toHaveTextContent('usage-ok'))
  expect(api.agyCli).toHaveBeenCalledWith('usage', false)
})

test('nothing to migrate: settings are not written', async () => {
  const api = fakeApi()
  render(<Probe api={api} />)
  await waitFor(() => expect(screen.getByTestId('loaded')).toHaveTextContent('true'))
  expect(api.updateSettings).not.toHaveBeenCalled()
})
