import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ContextCard } from '../../src/renderer/src/components/ContextCard'
import { Sidebar } from '../../src/renderer/src/components/Sidebar'
import { SessionRail } from '../../src/renderer/src/components/SessionRail'
import App from '../../src/renderer/src/App'
import { fakeApi, turn1View } from './helpers'

test('ContextCard shows percent and totals only, no invented breakdown', async () => {
  const api = fakeApi()
  render(<ContextCard usage={{ used: 10676, size: 1048576 }} sessionId="s1" api={api} />)
  expect(screen.getByText('Context · 1%')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: /Context · 1%/ }))
  expect(screen.getByText('10.7K / 1M tokens')).toBeInTheDocument()
  for (const bogus of ['System prompt', 'Messages', 'Tools', 'Autocompact', 'Free space'])
    expect(screen.queryByText(new RegExp(bogus, 'i'))).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: '/compact' }))
  expect(api.send).toHaveBeenCalledWith('s1', '/compact')
})

test('ContextCard with no usage yet shows a dash', async () => {
  render(<ContextCard usage={null} sessionId="s1" api={fakeApi()} />)
  await userEvent.click(screen.getByRole('button', { name: /Context/ }))
  expect(screen.getByText('—')).toBeInTheDocument()
})

test('Sidebar lists sessions grouped by cwd and loads on click', async () => {
  const api = fakeApi()
  api.listSessions.mockResolvedValue([
    { sessionId: 's-old', title: 'Old one', cwd: 'C:\\w' },
    { sessionId: 's-2', title: 'Other', cwd: 'D:\\x' }
  ])
  const onOpen = vi.fn()
  render(<Sidebar api={api} activeId={null} onOpen={onOpen} />)
  await userEvent.click(await screen.findByRole('button', { name: 'Old one' }))
  expect(api.loadSession).toHaveBeenCalledWith('s-old', 'C:\\w')
  await waitFor(() =>
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 's-old' }), 'C:\\w')
  )
  // Group headers show the folder name; the full path is the tooltip.
  expect(screen.getByRole('heading', { name: 'w' })).toHaveAttribute('title', 'C:\\w')
  expect(screen.getByRole('heading', { name: 'x' })).toHaveAttribute('title', 'D:\\x')
})

test('+ New does nothing when the folder picker is cancelled', async () => {
  const api = fakeApi()
  render(<Sidebar api={api} activeId={null} onOpen={vi.fn()} />)
  await userEvent.click(screen.getByRole('button', { name: 'New session' }))
  await waitFor(() => expect(api.pickFolder).toHaveBeenCalled())
  expect(api.newSession).not.toHaveBeenCalled()
})

test('+ New creates a session in the picked folder', async () => {
  const api = fakeApi()
  api.pickFolder.mockResolvedValue('C:\\proj')
  const onOpen = vi.fn()
  render(<Sidebar api={api} activeId={null} onOpen={onOpen} />)
  await userEvent.click(screen.getByRole('button', { name: 'New session' }))
  await waitFor(() => expect(api.newSession).toHaveBeenCalledWith('C:\\proj'))
  await waitFor(() =>
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'new' }), 'C:\\proj')
  )
})

test('SessionRail shows the Context card', () => {
  render(<SessionRail view={turn1View()} api={fakeApi()} />)
  expect(screen.getByText(/^Context · /)).toBeInTheDocument()
})

async function openOne(api = fakeApi()): Promise<ReturnType<typeof fakeApi>> {
  api.listSessions.mockResolvedValue([{ sessionId: 's1', title: 'Probe', cwd: 'C:\\w' }])
  api.loadSession.mockResolvedValue({ sessionId: 's1', configOptions: [] })
  render(<App api={api} />)
  await userEvent.click(await screen.findByRole('button', { name: 'Probe' }))
  return api
}

test('title bar: session title, and the rail toggle shows/hides the Context card', async () => {
  await openOne()
  const bar = screen.getByRole('banner')
  expect(bar).toHaveTextContent('Probe')
  expect(screen.getByText(/^Context/)).toBeInTheDocument()
  await userEvent.click(within(bar).getByRole('button', { name: 'Hide session rail' }))
  expect(screen.queryByText(/^Context/)).toBeNull()
  await userEvent.click(within(bar).getByRole('button', { name: 'Show session rail' }))
  expect(screen.getByText(/^Context/)).toBeInTheDocument()
})

test('title bar: sidebar toggle, also on Ctrl+B', async () => {
  await openOne()
  const bar = screen.getByRole('banner')
  await userEvent.click(within(bar).getByRole('button', { name: 'Hide sidebar' }))
  expect(screen.queryByRole('navigation', { name: 'Sessions' })).toBeNull()
  await userEvent.keyboard('{Control>}b{/Control}')
  expect(screen.getByRole('navigation', { name: 'Sessions' })).toBeInTheDocument()
})

test('App opens a new session and sends from the composer', async () => {
  const api = fakeApi()
  api.pickFolder.mockResolvedValue('C:\\proj')
  api.newSession.mockResolvedValue({
    sessionId: 'n1',
    configOptions: [],
    tierName: 'Antigravity Starter Quota'
  })
  render(<App api={api} />)
  // New session opens the welcome composer; nothing is created until the first message.
  await userEvent.click(screen.getByRole('button', { name: 'New session' }))
  expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument()
  expect(api.pickFolder).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: /Choose folder/ }))
  await waitFor(() => expect(screen.getByRole('button', { name: /proj/ })).toBeInTheDocument())
  const input = screen.getByRole('textbox', { name: 'Message' })
  await userEvent.type(input, 'hello{Enter}')
  await waitFor(() => expect(api.send).toHaveBeenCalledWith('n1', 'hello'))
  expect(api.newSession).toHaveBeenCalledWith('C:\\proj')
  expect(within(screen.getByTestId('composer-controls')).getByText('proj')).toBeInTheDocument()
})

test('welcome: sending without a folder asks for one; cancelling keeps the text', async () => {
  const api = fakeApi()
  render(<App api={api} />)
  await userEvent.keyboard('{Control>}n{/Control}')
  const input = screen.getByRole('textbox', { name: 'Message' })
  await userEvent.type(input, 'draft{Enter}')
  await waitFor(() => expect(api.pickFolder).toHaveBeenCalled())
  expect(api.newSession).not.toHaveBeenCalled()
  expect(input).toHaveValue('draft')
})
