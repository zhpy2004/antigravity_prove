import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '../../src/renderer/src/App'
import { DEFAULT_SETTINGS } from '../../src/shared/app-settings'
import type { HostBroadcast } from '../../src/shared/ipc-contract'
import { fakeApi } from './helpers'

test('upgrade-available banner is non-intrusive and triggers one-click reload', async () => {
  const api = fakeApi()
  let push: (e: HostBroadcast) => void = () => {}
  api.onHost.mockImplementation((cb: (e: HostBroadcast) => void) => {
    push = cb
    return () => {}
  })
  api.agyUpgradeState.mockResolvedValue({
    upgrade: {
      currentVersion: '1.6.0',
      availableVersion: '1.6.1',
      availablePath: 'C:\\new\\agy.exe'
    },
    versionNotice: null
  })
  let resolveReload!: () => void
  api.restartAgent.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        resolveReload = resolve
      })
  )

  render(<App api={api} />)
  const banner = await screen.findByText('New agy Core available (1.6.1)')
  const container = banner.closest('[role="status"]')!
  expect(container).toHaveClass('banner-upgrade')
  expect(container).not.toHaveAttribute('role', 'alert')

  const btn = screen.getByRole('button', { name: 'Reload now' })
  await userEvent.click(btn)
  expect(api.restartAgent).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('button', { name: 'Reloading…' })).toBeDisabled()

  await act(async () => {
    resolveReload()
    push({ type: 'upgrade', upgrade: null })
  })
  await waitFor(() =>
    expect(screen.queryByText('New agy Core available (1.6.1)')).not.toBeInTheDocument()
  )
})

test('unseen version notice displays exact approved copy in en and zh and dismiss persists version', async () => {
  const api = fakeApi()
  api.getSettings.mockResolvedValue({ ...DEFAULT_SETTINGS, lang: 'zh' })
  api.agyUpgradeState.mockResolvedValue({
    upgrade: null,
    versionNotice: { version: '1.6.1', previousVersion: '1.6.0' }
  })
  const { unmount } = render(<App api={api} />)
  expect(await screen.findByText('首次运行 agy 核心 1.6.1')).toBeInTheDocument()
  expect(screen.getByText('点击查看变更日志')).toBeInTheDocument()

  await userEvent.click(screen.getByRole('button', { name: '忽略此版本提示' }))
  expect(api.acknowledgeAgyVersion).toHaveBeenCalledWith('1.6.1')
  unmount()

  const apiEn = fakeApi()
  apiEn.getSettings.mockResolvedValue({ ...DEFAULT_SETTINGS, lang: 'en' })
  apiEn.agyUpgradeState.mockResolvedValue({
    upgrade: null,
    versionNotice: { version: '1.6.1', previousVersion: '1.6.0' }
  })
  render(<App api={apiEn} />)
  expect(await screen.findByText('Running agy Core 1.6.1 for the first time')).toBeInTheDocument()
  expect(screen.getByText('Click to view changelog')).toBeInTheDocument()
})

test('clicking View changelog opens accessible dialog, persists seen version, and restores focus on Escape', async () => {
  const api = fakeApi()
  let push: (e: HostBroadcast) => void = () => {}
  api.onHost.mockImplementation((cb: (e: HostBroadcast) => void) => {
    push = cb
    return () => {}
  })
  api.agyUpgradeState.mockResolvedValue({
    upgrade: null,
    versionNotice: { version: '1.6.1', previousVersion: '1.6.0' }
  })
  api.acknowledgeAgyVersion.mockImplementation(async () => {
    push({ type: 'version-notice', notice: null })
  })
  api.agyChangelog.mockResolvedValue('agy 1.6.1\n- Added max effort level')

  render(<App api={api} />)
  const openBtn = await screen.findByRole('button', { name: 'View changelog' })
  openBtn.focus()
  await userEvent.click(openBtn)

  expect(api.acknowledgeAgyVersion).toHaveBeenCalledWith('1.6.1')
  const dialog = await screen.findByRole('dialog', { name: 'agy Core 1.6.1 changelog' })
  expect(dialog).toHaveAttribute('aria-modal', 'true')
  expect(await screen.findByText(/Added max effort level/)).toBeInTheDocument()

  // Notice banner cleared immediately after acknowledge, while dialog remains open.
  expect(screen.queryByText('Click to view changelog')).not.toBeInTheDocument()

  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(document.activeElement).not.toBe(document.body)
  expect(screen.getByRole('button', { name: 'Settings' })).toHaveFocus()
})

test('ChangelogDialog restores focus to main container when both trigger and sidebar Settings button are gone', async () => {
  const api = fakeApi()
  let push: (e: HostBroadcast) => void = () => {}
  api.onHost.mockImplementation((cb: (e: HostBroadcast) => void) => {
    push = cb
    return () => {}
  })
  api.agyUpgradeState.mockResolvedValue({
    upgrade: null,
    versionNotice: { version: '1.6.1', previousVersion: '1.6.0' }
  })
  api.acknowledgeAgyVersion.mockImplementation(async () => {
    push({ type: 'version-notice', notice: null })
  })
  api.agyChangelog.mockResolvedValue('agy 1.6.1')
  localStorage.setItem('layout.sidebar', '0')

  render(<App api={api} />)
  await userEvent.click(await screen.findByRole('button', { name: 'View changelog' }))
  await screen.findByRole('dialog', { name: 'agy Core 1.6.1 changelog' })

  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(document.activeElement).not.toBe(document.body)
  expect(screen.getByRole('main')).toHaveFocus()
})
