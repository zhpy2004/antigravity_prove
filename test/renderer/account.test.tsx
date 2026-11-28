import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '../../src/renderer/src/App'
import { DEFAULT_SETTINGS } from '../../src/shared/app-settings'
import type { HostBroadcast } from '../../src/shared/ipc-contract'
import { fakeApi, fx } from './helpers'

const INIT = fx('agy-cli/initialize.json')
const INFO = {
  name: INIT.agentInfo.name,
  version: INIT.agentInfo.version,
  authMethods: INIT.authMethods,
  promptCapabilities: { image: true, embeddedContext: true },
  canLogout: true
}
const CREDITS = JSON.parse(JSON.stringify(fx('agy-cli/credits.json')))

function accountApi() {
  const api = fakeApi()
  api.agentInfo.mockResolvedValue({ info: INFO, loggedOut: false })
  api.authSelected.mockResolvedValue('oauth-personal')
  api.agyCli.mockImplementation(async (command: string) =>
    command === 'credits'
      ? { ok: true, command, data: CREDITS.command.data, text: CREDITS.response, fetchedAt: 1 }
      : { ok: false, command, reason: 'failed', text: '', fetchedAt: 1 }
  )
  return api
}
async function openAccount(api = accountApi()) {
  render(<App api={api} />)
  await userEvent.click(screen.getByRole('button', { name: 'Settings' }))
  await userEvent.click(screen.getByRole('tab', { name: 'Account' }))
  return api
}

test('lists agy login methods and marks the one in use', async () => {
  await openAccount()
  const list = await screen.findByRole('list', { name: 'Login methods' })
  const rows = within(list).getAllByRole('listitem')
  expect(rows.map((r) => r.querySelector('.auth-name')?.textContent)).toEqual([
    'Log in with Google',
    'Log in with Gemini Enterprise',
    'Gemini API key',
    'Gemini Enterprise Agent Platform'
  ])
  expect(within(rows[0]).getByText('Current')).toBeInTheDocument()
  expect(within(rows[0]).queryByRole('button', { name: /Use this/ })).toBeNull()
  // agy's own interactive login only covers Google; the others are set up in agy itself
  expect(within(rows[2]).queryByRole('button')).toBeNull()
  expect(within(rows[2]).getByText('Set this up in the agy command line')).toBeInTheDocument()
})

test('plan from the last session, with an upgrade link and when it was seen', async () => {
  const api = accountApi()
  api.getSettings.mockResolvedValue({
    ...DEFAULT_SETTINGS,
    lastTier: {
      name: 'Antigravity Starter Quota',
      upgradeUri: 'https://antigravity.google/g1-upgrade',
      seenAt: Date.now() - 60_000
    }
  })
  await openAccount(api)
  expect(await screen.findByText('Antigravity Starter Quota')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Upgrade' }))
  expect(api.openExternal).toHaveBeenCalledWith('https://antigravity.google/g1-upgrade')
  expect(screen.getByText(/Seen/)).toBeInTheDocument()
})

test('no plan seen yet, AI credits from /credits, and a note that agy gives no email', async () => {
  const api = await openAccount()
  expect(screen.getByText('Shown after you open any session')).toBeInTheDocument()
  expect(api.agyCli).toHaveBeenCalledWith('credits', false)
  const credits = await screen.findByLabelText('AI credits')
  expect(credits).toHaveTextContent('0')
  expect(screen.getByText(/agy does not report the account email/)).toBeInTheDocument()
})

test('log out asks first; cancel does nothing, confirm logs out', async () => {
  const api = await openAccount()
  await userEvent.click(await screen.findByRole('button', { name: 'Log out' }))
  const dialog = screen.getByRole('dialog')
  expect(dialog).toHaveTextContent(/every place on this computer that uses agy/)
  await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  expect(api.logout).not.toHaveBeenCalled()
  expect(screen.queryByRole('dialog')).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: 'Log out' }))
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Log out' }))
  expect(api.logout).toHaveBeenCalledTimes(1)
})

test("Google login opens agy's own login window after asking first, and shows its progress", async () => {
  const api = accountApi()
  api.agentInfo.mockResolvedValue({ info: INFO, loggedOut: true })
  const subs: ((e: HostBroadcast) => void)[] = []
  api.onHost.mockImplementation((cb: (e: HostBroadcast) => void) => {
    subs.push(cb)
    return () => {}
  })
  const push = (e: HostBroadcast): void => act(() => subs.forEach((cb) => cb(e)))
  await openAccount(api)
  await userEvent.click(await screen.findByRole('button', { name: 'Use this: Log in with Google' }))
  const dialog = screen.getByRole('dialog')
  expect(dialog).toHaveTextContent(/terminal window/)
  await userEvent.click(within(dialog).getByRole('button', { name: 'Open login window' }))
  expect(api.loginWithGoogle).toHaveBeenCalledTimes(1)
  expect(api.authenticate).not.toHaveBeenCalled()
  push({ type: 'login', state: 'waiting' })
  // signing in in the browser usually finishes it; the code is only a fallback
  expect(screen.getByRole('status')).toHaveTextContent(/usually finishes by itself/)
  push({ type: 'login', state: 'done' })
  expect(screen.getByRole('status')).toHaveTextContent('Signed in. The login window was closed.')
  push({ type: 'login', state: 'failed' })
  expect(screen.getByRole('status')).toHaveTextContent(/wasn't finished/)
  push({ type: 'login', state: 'timeout' })
  expect(screen.getByRole('status')).toHaveTextContent(/Stopped waiting/)
})

test('logged out: a banner with a way to log in, and sending is blocked', async () => {
  const api = fakeApi()
  const subs: Array<(e: HostBroadcast) => void> = []
  const push = (e: HostBroadcast): void => subs.forEach((cb) => cb(e))
  api.onHost.mockImplementation((cb: (e: HostBroadcast) => void) => {
    subs.push(cb)
    return () => {}
  })
  api.listSessions.mockResolvedValue([{ sessionId: 's1', title: 'Probe', cwd: 'C:\\w' }])
  api.loadSession.mockResolvedValue({ sessionId: 's1', configOptions: [] })
  render(<App api={api} />)
  await userEvent.click(await screen.findByRole('button', { name: 'Probe' }))
  act(() => push({ type: 'agent', info: INFO, loggedOut: true }))
  const banner = screen.getByRole('alert', { name: 'agy is not logged in' })
  await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), 'hi')
  expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
  await userEvent.click(within(banner).getByRole('button', { name: 'Log in' }))
  expect(screen.getByRole('tab', { name: 'Account' })).toHaveAttribute('aria-selected', 'true')
  // straight to the Google login step, not just the page
  const dialog = screen.getByRole('dialog')
  expect(dialog).toHaveTextContent(/terminal window/)
  await userEvent.click(within(dialog).getByRole('button', { name: 'Open login window' }))
  expect(api.loginWithGoogle).toHaveBeenCalledTimes(1)
})

test("the banner's Log in opens the login step once, not every time Settings opens again", async () => {
  const api = fakeApi()
  const subs: Array<(e: HostBroadcast) => void> = []
  const push = (e: HostBroadcast): void => subs.forEach((cb) => cb(e))
  api.onHost.mockImplementation((cb: (e: HostBroadcast) => void) => {
    subs.push(cb)
    return () => {}
  })
  render(<App api={api} />)
  await waitFor(() => expect(api.agentInfo).toHaveBeenCalled())
  await act(async () => {}) // let the start-up agent query land first
  act(() => push({ type: 'agent', info: INFO, loggedOut: true }))
  await userEvent.click(screen.getByRole('button', { name: 'Log in' }))
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
  // other section and back
  await userEvent.click(screen.getByRole('tab', { name: 'General' }))
  await userEvent.click(screen.getByRole('tab', { name: 'Account' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  // leave settings and come back through the gear
  await userEvent.click(screen.getByRole('button', { name: 'Back' }))
  await userEvent.click(screen.getByRole('button', { name: 'Settings' }))
  await userEvent.click(screen.getByRole('tab', { name: 'Account' }))
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('the session list is read again once a login finishes', async () => {
  const api = fakeApi()
  const subs: Array<(e: HostBroadcast) => void> = []
  const push = (e: HostBroadcast): void => subs.forEach((cb) => cb(e))
  api.onHost.mockImplementation((cb: (e: HostBroadcast) => void) => {
    subs.push(cb)
    return () => {}
  })
  api.listSessions
    .mockRejectedValueOnce(new Error('RpcError: Authentication required'))
    .mockResolvedValue([{ sessionId: 's1', title: 'Probe', cwd: 'C:\\w' }])
  render(<App api={api} />)
  expect(await screen.findByText(/Authentication required/)).toBeInTheDocument()
  act(() => push({ type: 'login', state: 'done' }))
  expect(await screen.findByRole('button', { name: 'Probe' })).toBeInTheDocument()
  expect(screen.queryByText(/Authentication required/)).toBeNull()
})
