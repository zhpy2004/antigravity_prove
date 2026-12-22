import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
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
      <span data-testid="refresh-state">{h.catalogRefresh?.state ?? 'missing'}</span>
      <span data-testid="quota-refresh-state">{h.quotaRefresh?.state ?? 'missing'}</span>
      <span data-testid="usage-fetched">{h.cli.usage?.fetchedAt ?? 'none'}</span>
      <button type="button" onClick={() => void h.refreshCatalog?.()}>
        Refresh
      </button>
      <button type="button" onClick={() => void h.refreshQuota?.(true)}>
        Refresh Quota
      </button>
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
  localStorage.setItem(
    'welcome.config',
    JSON.stringify({ model: 'gemini-3.8-flash', speed: 'fast', empty: '  ', x: 1 })
  )
  const api = fakeApi()
  render(<Probe api={api} />)
  await waitFor(() =>
    expect(api.updateSettings).toHaveBeenCalledWith({
      lang: 'zh',
      newSession: { model: 'gemini-3.8-flash', speed: 'fast' }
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

test('refreshCatalog tracks refreshing, updates catalog strictly without mutating usage, and retains cache on error', async () => {
  const api = fakeApi()
  const cached = {
    configOptions: [{ id: 'model', name: 'Model', currentValue: 'm1', options: [] }],
    fetchedAt: 100
  }
  api.runtimeCatalog.mockResolvedValue(cached)
  let resolveFirst!: (v: unknown) => void
  api.refreshRuntimeCatalog = vi.fn(
    () =>
      new Promise((res) => {
        resolveFirst = res
      })
  )
  render(<Probe api={api} />)
  await waitFor(() => expect(screen.getByTestId('catalog')).toHaveTextContent('model'))
  expect(screen.getByTestId('refresh-state')).toHaveTextContent('idle')

  await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  expect(screen.getByTestId('refresh-state')).toHaveTextContent('refreshing')
  expect(api.refreshRuntimeCatalog).toHaveBeenCalledTimes(1)

  act(() =>
    resolveFirst({
      ok: true,
      catalog: {
        configOptions: [
          { id: 'model', name: 'Model', currentValue: 'm1', options: [] },
          { id: 'speed', name: 'speed', currentValue: 'standard', options: [] }
        ],
        fetchedAt: 500
      },
      usage: { ok: true, command: 'usage', data: {}, text: '', fetchedAt: 500 }
    })
  )
  await waitFor(() => expect(screen.getByTestId('refresh-state')).toHaveTextContent('idle'))
  expect(screen.getByTestId('catalog')).toHaveTextContent('model,speed')
  // Strictly decoupled: refreshCatalog must not overwrite cli.usage.
  expect(screen.getByTestId('usage')).toHaveTextContent('none')

  api.refreshRuntimeCatalog.mockResolvedValueOnce({
    ok: false,
    catalog: {
      configOptions: [
        { id: 'model', name: 'Model', currentValue: 'm1', options: [] },
        { id: 'speed', name: 'speed', currentValue: 'standard', options: [] }
      ],
      fetchedAt: 500
    },
    usage: { ok: false, command: 'usage', reason: 'failed', text: '', fetchedAt: 600 }
  })
  await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  await waitFor(() => expect(screen.getByTestId('refresh-state')).toHaveTextContent('error'))
  expect(screen.getByTestId('catalog')).toHaveTextContent('model,speed')
  expect(screen.getByTestId('usage')).toHaveTextContent('none')
})

test('refreshCatalog does not overwrite a newer catalog broadcast or newer refresh received while in flight', async () => {
  const api = fakeApi()
  let push: (e: HostBroadcast) => void = () => {}
  api.onHost.mockImplementation((cb: (e: HostBroadcast) => void) => {
    push = cb
    return () => {}
  })
  let resolveFirst!: (v: unknown) => void
  let resolveSecond!: (v: unknown) => void
  api.refreshRuntimeCatalog = vi
    .fn()
    .mockImplementationOnce(() => new Promise((r) => (resolveFirst = r)))
    .mockImplementationOnce(() => new Promise((r) => (resolveSecond = r)))

  render(<Probe api={api} />)
  await waitFor(() => expect(screen.getByTestId('loaded')).toHaveTextContent('true'))

  await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  // A live catalog broadcast lands while the manual refresh is still pending.
  act(() =>
    push({
      type: 'catalog',
      catalog: {
        configOptions: [{ id: 'broadcast_dim', name: 'Broadcast', currentValue: '1', options: [] }],
        fetchedAt: 999
      }
    })
  )
  expect(screen.getByTestId('catalog')).toHaveTextContent('broadcast_dim')

  // Start a second overlapping manual refresh before the first resolves.
  await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))

  // Older refresh resolves with stale catalog and error: must not clobber broadcast or state.
  await act(async () => {
    resolveFirst({
      ok: false,
      catalog: {
        configOptions: [{ id: 'stale_dim', name: 'Stale', currentValue: '1', options: [] }],
        fetchedAt: 100
      },
      usage: { ok: false, command: 'usage', reason: 'failed', text: '', fetchedAt: 100 }
    })
    await Promise.resolve()
  })
  expect(screen.getByTestId('catalog')).toHaveTextContent('broadcast_dim')
  expect(screen.getByTestId('refresh-state')).toHaveTextContent('refreshing')

  // Second refresh resolves after no further broadcast: updates state cleanly.
  await act(async () => {
    resolveSecond({
      ok: true,
      catalog: {
        configOptions: [{ id: 'fresh_dim', name: 'Fresh', currentValue: '1', options: [] }],
        fetchedAt: 1500
      },
      usage: { ok: true, command: 'usage', data: {}, text: '', fetchedAt: 1500 }
    })
    await Promise.resolve()
  })
  await waitFor(() => expect(screen.getByTestId('refresh-state')).toHaveTextContent('idle'))
  expect(screen.getByTestId('catalog')).toHaveTextContent('fresh_dim')
  expect(screen.getByTestId('usage')).toHaveTextContent('none')

  // Single refresh resolving after a newer catalog broadcast must also leave the broadcast intact.
  let resolveThird!: (v: unknown) => void
  api.refreshRuntimeCatalog.mockImplementationOnce(() => new Promise((r) => (resolveThird = r)))
  await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  act(() =>
    push({
      type: 'catalog',
      catalog: {
        configOptions: [{ id: 'newer_broadcast', name: 'Newer', currentValue: '1', options: [] }],
        fetchedAt: 2000
      }
    })
  )
  await act(async () => {
    resolveThird({
      ok: true,
      catalog: {
        configOptions: [{ id: 'older_manual', name: 'Older', currentValue: '1', options: [] }],
        fetchedAt: 1800
      },
      usage: { ok: true, command: 'usage', data: {}, text: '', fetchedAt: 1800 }
    })
    await Promise.resolve()
  })
  expect(screen.getByTestId('catalog')).toHaveTextContent('newer_broadcast')
  expect(screen.getByTestId('refresh-state')).toHaveTextContent('idle')
})

test('cli broadcast with failed usage retains cache for transient errors and clears it for account changes', async () => {
  const api = fakeApi()
  let push: (e: HostBroadcast) => void = () => {}
  api.onHost.mockImplementation((cb: (e: HostBroadcast) => void) => {
    push = cb
    return () => {}
  })
  render(<Probe api={api} />)
  await waitFor(() => expect(screen.getByTestId('loaded')).toHaveTextContent('true'))
  act(() =>
    push({
      type: 'cli',
      result: { ok: true, command: 'usage', data: {}, text: '', fetchedAt: 1 }
    })
  )
  expect(screen.getByTestId('usage')).toHaveTextContent('usage-ok')
  act(() =>
    push({
      type: 'cli',
      result: { ok: false, command: 'usage', reason: 'failed', text: 'offline', fetchedAt: 2 }
    })
  )
  expect(screen.getByTestId('usage')).toHaveTextContent('usage-ok')
  act(() =>
    push({
      type: 'cli',
      result: { ok: false, command: 'usage', reason: 'timeout', text: 'timeout', fetchedAt: 3 }
    })
  )
  expect(screen.getByTestId('usage')).toHaveTextContent('usage-ok')
  act(() =>
    push({
      type: 'cli',
      result: { ok: false, command: 'usage', reason: 'unparsed', text: 'bad', fetchedAt: 4 }
    })
  )
  expect(screen.getByTestId('usage')).toHaveTextContent('usage-ok')

  // Account-level transitions must clear the previous account's cached quota immediately.
  act(() =>
    push({
      type: 'cli',
      result: { ok: false, command: 'usage', reason: 'logged-out', text: '', fetchedAt: 5 }
    })
  )
  expect(screen.getByTestId('usage')).toHaveTextContent('none')

  act(() =>
    push({
      type: 'cli',
      result: { ok: true, command: 'usage', data: {}, text: '', fetchedAt: 6 }
    })
  )
  expect(screen.getByTestId('usage')).toHaveTextContent('usage-ok')
  act(() =>
    push({
      type: 'cli',
      result: { ok: false, command: 'usage', reason: 'no-account-quota', text: '', fetchedAt: 7 }
    })
  )
  expect(screen.getByTestId('usage')).toHaveTextContent('none')
})

test('refreshQuota tracks quota-refresh broadcast, guards out-of-order responses, and clears on logged-out', async () => {
  const api = fakeApi()
  let push: (e: HostBroadcast) => void = () => {}
  api.onHost.mockImplementation((cb: (e: HostBroadcast) => void) => {
    push = cb
    return () => {}
  })
  let resolveFirst!: (v: unknown) => void
  let resolveSecond!: (v: unknown) => void
  api.refreshAccountQuota
    .mockImplementationOnce(() => new Promise((r) => (resolveFirst = r)))
    .mockImplementationOnce(() => new Promise((r) => (resolveSecond = r)))

  render(<Probe api={api} />)
  await waitFor(() => expect(screen.getByTestId('loaded')).toHaveTextContent('true'))
  expect(screen.getByTestId('quota-refresh-state')).toHaveTextContent('idle')

  act(() => push({ type: 'quota-refresh', state: 'refreshing' }))
  expect(screen.getByTestId('quota-refresh-state')).toHaveTextContent('refreshing')
  act(() => push({ type: 'quota-refresh', state: 'error' }))
  expect(screen.getByTestId('quota-refresh-state')).toHaveTextContent('error')

  await userEvent.click(screen.getByRole('button', { name: 'Refresh Quota' }))
  expect(api.refreshAccountQuota).toHaveBeenCalledWith(true)
  expect(screen.getByTestId('quota-refresh-state')).toHaveTextContent('refreshing')

  await userEvent.click(screen.getByRole('button', { name: 'Refresh Quota' }))
  // Older response arrives late: must not overwrite newer refresh state or usage.
  await act(async () => {
    resolveFirst({ ok: true, command: 'usage', data: {}, text: '', fetchedAt: 100 })
    await Promise.resolve()
  })
  expect(screen.getByTestId('quota-refresh-state')).toHaveTextContent('refreshing')
  expect(screen.getByTestId('usage-fetched')).toHaveTextContent('0')

  await act(async () => {
    resolveSecond({ ok: true, command: 'usage', data: {}, text: '', fetchedAt: 200 })
    await Promise.resolve()
  })
  await waitFor(() => expect(screen.getByTestId('quota-refresh-state')).toHaveTextContent('idle'))
  expect(screen.getByTestId('usage-fetched')).toHaveTextContent('200')

  // Transient error retains cached usage.
  api.refreshAccountQuota.mockResolvedValueOnce({
    ok: false,
    command: 'usage',
    reason: 'timeout',
    text: '',
    fetchedAt: 300
  })
  await userEvent.click(screen.getByRole('button', { name: 'Refresh Quota' }))
  await waitFor(() => expect(screen.getByTestId('quota-refresh-state')).toHaveTextContent('error'))
  expect(screen.getByTestId('usage')).toHaveTextContent('usage-ok')
  expect(screen.getByTestId('usage-fetched')).toHaveTextContent('200')

  // logged-out clears cached usage.
  api.refreshAccountQuota.mockResolvedValueOnce({
    ok: false,
    command: 'usage',
    reason: 'logged-out',
    text: '',
    fetchedAt: 400
  })
  await userEvent.click(screen.getByRole('button', { name: 'Refresh Quota' }))
  await waitFor(() => expect(screen.getByTestId('usage')).toHaveTextContent('none'))
  expect(screen.getByTestId('usage-fetched')).toHaveTextContent('400')

  // A newer cli usage broadcast arriving while refreshQuota is pending must not be clobbered
  // (including quotaRefresh state when the stale call settles as failed).
  let resolveThird!: (v: unknown) => void
  api.refreshAccountQuota.mockImplementationOnce(() => new Promise((r) => (resolveThird = r)))
  await userEvent.click(screen.getByRole('button', { name: 'Refresh Quota' }))
  act(() => {
    push({
      type: 'cli',
      result: { ok: true, command: 'usage', data: {}, text: '', fetchedAt: 999 }
    })
    push({ type: 'quota-refresh', state: 'idle' })
  })
  await act(async () => {
    resolveThird({ ok: false, command: 'usage', reason: 'timeout', text: '', fetchedAt: 500 })
    await Promise.resolve()
  })
  expect(screen.getByTestId('usage-fetched')).toHaveTextContent('999')
  expect(screen.getByTestId('quota-refresh-state')).toHaveTextContent('idle')
})
