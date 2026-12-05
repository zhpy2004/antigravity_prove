import { act, render, screen, within } from '@testing-library/react'
import type { HostBroadcast } from '../../src/shared/ipc-contract'
import userEvent from '@testing-library/user-event'
import App from '../../src/renderer/src/App'
import { fakeApi, fx } from './helpers'

const OPTIONS = fx('session-new.json').configOptions

async function openSession(api = fakeApi()): Promise<ReturnType<typeof fakeApi>> {
  api.listSessions.mockResolvedValue([{ sessionId: 's1', title: 'Probe', cwd: 'C:\\w' }])
  api.loadSession.mockResolvedValue({ sessionId: 's1', configOptions: [] })
  render(<App api={api} />)
  await userEvent.click(await screen.findByRole('button', { name: 'Probe' }))
  return api
}

test('the sidebar Settings button opens the settings page in place of the chat; Esc returns', async () => {
  await openSession()
  expect(screen.getByRole('textbox', { name: 'Message' })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Settings' }))
  expect(screen.getByRole('tablist', { name: 'Settings' })).toBeInTheDocument()
  expect(screen.queryByRole('textbox', { name: 'Message' })).toBeNull()
  expect(screen.queryByText(/^Context/)).toBeNull() // rail hidden
  expect(screen.getByRole('navigation', { name: 'Sessions' })).toBeInTheDocument()
  await userEvent.keyboard('{Escape}')
  expect(screen.queryByRole('tablist', { name: 'Settings' })).toBeNull()
  expect(screen.getByRole('textbox', { name: 'Message' })).toBeInTheDocument()
  expect(screen.getByRole('banner')).toHaveTextContent('Probe')
})

test('Ctrl+, opens settings and the Back button closes them', async () => {
  await openSession()
  await userEvent.keyboard('{Control>},{/Control}')
  expect(screen.getByRole('tablist', { name: 'Settings' })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Back' }))
  expect(screen.queryByRole('tablist', { name: 'Settings' })).toBeNull()
})

test('six sections; clicking one selects it', async () => {
  render(<App api={fakeApi()} />)
  await userEvent.click(screen.getByRole('button', { name: 'Settings' }))
  const tabs = within(screen.getByRole('tablist', { name: 'Settings' })).getAllByRole('tab')
  expect(tabs.map((t) => t.textContent)).toEqual([
    'General',
    'Account',
    'Usage',
    'agy settings',
    'Plugins',
    'About'
  ])
  expect(tabs[0]).toHaveAttribute('aria-selected', 'true')
  await userEvent.click(tabs[1])
  expect(tabs[1]).toHaveAttribute('aria-selected', 'true')
  expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', tabs[1].id)
})

test('general preferences save through updateSettings', async () => {
  localStorage.setItem('agy.configOptions', JSON.stringify(OPTIONS))
  const api = fakeApi()
  render(<App api={api} />)
  await userEvent.click(screen.getByRole('button', { name: 'Settings' }))
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Theme' }), 'dark')
  expect(api.updateSettings).toHaveBeenCalledWith({ theme: 'dark' })
  await userEvent.selectOptions(
    screen.getByRole('combobox', { name: 'Default transcript view' }),
    'verbose'
  )
  expect(api.updateSettings).toHaveBeenCalledWith({ defaultView: 'verbose' })
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Model' }), 'gemini-3.8-flash')
  expect(api.updateSettings).toHaveBeenCalledWith({ newSession: { model: 'gemini-3.8-flash' } })
  await userEvent.click(screen.getByRole('switch', { name: 'Agent asks a question' }))
  expect(api.updateSettings).toHaveBeenCalledWith({
    notifications: { permission: true, ask: false, turnEnd: true }
  })
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Language' }), 'zh')
  expect(api.updateSettings).toHaveBeenCalledWith({ lang: 'zh' })
  expect(await screen.findByRole('tablist', { name: '设置' })).toBeInTheDocument()
})

test('on/off preferences are toggle switches, label first', async () => {
  localStorage.setItem('agy.configOptions', JSON.stringify(OPTIONS))
  render(<App api={fakeApi()} />)
  await userEvent.click(screen.getByRole('button', { name: 'Settings' }))
  expect(screen.queryAllByRole('checkbox')).toEqual([])
  const switches = screen.getAllByRole('switch')
  expect(switches.length).toBeGreaterThanOrEqual(6)
  for (const s of switches) {
    expect(s).toHaveClass('switch')
    // the text comes before the switch in its row
    expect(s.parentElement?.lastElementChild).toBe(s)
  }
})

test('without a known option list the new-session pickers explain why', async () => {
  render(<App api={fakeApi()} />)
  await userEvent.click(screen.getByRole('button', { name: 'Settings' }))
  expect(screen.getByText('Open any session to load the model list')).toBeInTheDocument()
  expect(screen.queryByRole('combobox', { name: 'Model' })).toBeNull()
})

test('clicking a system notification brings its session to front', async () => {
  const api = fakeApi()
  // like ipcRenderer: every subscriber gets each broadcast
  const subs: ((e: HostBroadcast) => void)[] = []
  const push = (e: HostBroadcast): void => subs.forEach((cb) => cb(e))
  api.onHost.mockImplementation((cb: (e: HostBroadcast) => void) => {
    subs.push(cb)
    return () => {}
  })
  api.listSessions.mockResolvedValue([
    { sessionId: 's1', title: 'First', cwd: 'C:\\w' },
    { sessionId: 's2', title: 'Second', cwd: 'C:\\w' }
  ])
  api.loadSession.mockImplementation(async (id: string) => ({ sessionId: id, configOptions: [] }))
  render(<App api={api} />)
  await userEvent.click(await screen.findByRole('button', { name: 'First' }))
  await userEvent.click(screen.getByRole('button', { name: 'Second' }))
  await userEvent.click(screen.getByRole('button', { name: 'Settings' }))
  act(() => push({ type: 'activate', sessionId: 's1' }))
  expect(screen.queryByRole('tablist', { name: 'Settings' })).toBeNull()
  expect(screen.getByRole('banner')).toHaveTextContent('First')
})
