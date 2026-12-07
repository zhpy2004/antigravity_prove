import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '../../src/renderer/src/App'
import { Sidebar } from '../../src/renderer/src/components/Sidebar'
import type { ManagerEvent } from '../../src/shared/types'
import { fakeApi } from './helpers'

const LIST = [
  { sessionId: 's1', title: 'Alpha parser', cwd: 'C:\\w' },
  { sessionId: 's2', title: 'Beta docs', cwd: 'C:\\w' },
  { sessionId: 's3', title: 'Gamma', cwd: 'D:\\other' }
]

test('sidebar filter narrows sessions by title; Esc clears it', async () => {
  const api = fakeApi()
  api.listSessions.mockResolvedValue(LIST)
  render(<Sidebar api={api} activeId={null} onOpen={vi.fn()} />)
  await screen.findByRole('button', { name: /Alpha parser/ })
  const box = screen.getByRole('searchbox', { name: 'Filter sessions' })
  await userEvent.type(box, 'ALP')
  expect(screen.getByRole('button', { name: /Alpha parser/ })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /Beta docs/ })).toBeNull()
  // a folder with no match disappears
  expect(screen.queryByRole('button', { name: 'other' })).toBeNull()
  await userEvent.clear(box)
  await userEvent.type(box, 'zzz')
  expect(screen.getByText('No sessions match “zzz”')).toBeInTheDocument()
  await userEvent.keyboard('{Escape}')
  expect(box).toHaveValue('')
  expect(screen.getByRole('button', { name: /Gamma/ })).toBeInTheDocument()
})

test('a filter also searches collapsed folders', async () => {
  const api = fakeApi()
  api.listSessions.mockResolvedValue(LIST)
  render(<Sidebar api={api} activeId={null} onOpen={vi.fn()} />)
  await userEvent.click(await screen.findByRole('button', { name: 'other' }))
  expect(screen.queryByRole('button', { name: /Gamma/ })).toBeNull()
  await userEvent.type(screen.getByRole('searchbox', { name: 'Filter sessions' }), 'gam')
  expect(screen.getByRole('button', { name: /Gamma/ })).toBeInTheDocument()
})

test('each folder has its own New session button', async () => {
  const api = fakeApi()
  api.listSessions.mockResolvedValue(LIST)
  const onNew = vi.fn()
  render(<Sidebar api={api} activeId={null} onOpen={vi.fn()} onNew={onNew} />)
  await userEvent.click(await screen.findByRole('button', { name: 'New session in other' }))
  expect(onNew).toHaveBeenCalledWith('D:\\other')
})

test('folder New session opens the welcome screen with that folder chosen', async () => {
  const api = fakeApi()
  api.listSessions.mockResolvedValue(LIST)
  render(<App api={api} />)
  await userEvent.click(await screen.findByRole('button', { name: 'New session in other' }))
  expect(screen.getByRole('button', { name: 'Folder: other' })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'New session in w' }))
  expect(screen.getByRole('button', { name: 'Folder: w' })).toBeInTheDocument()
})

test('collapsed folders show how many sessions they hold', async () => {
  const api = fakeApi()
  api.listSessions.mockResolvedValue(LIST)
  render(<Sidebar api={api} activeId={null} onOpen={vi.fn()} />)
  const header = await screen.findByRole('button', { name: 'w' })
  expect(within(header).queryByText('2')).toBeNull()
  await userEvent.click(header)
  expect(within(header).getByText('2')).toBeInTheDocument()
})

test('sidebar width: keyboard-resizable separator, clamped and remembered', async () => {
  const { unmount } = render(<App api={fakeApi()} />)
  const sep = screen.getByRole('separator', { name: 'Resize sidebar' })
  expect(sep).toHaveAttribute('aria-valuenow', '260')
  fireEvent.keyDown(sep, { key: 'ArrowRight' })
  expect(sep).toHaveAttribute('aria-valuenow', '276')
  for (let i = 0; i < 20; i++) fireEvent.keyDown(sep, { key: 'ArrowRight' })
  expect(sep).toHaveAttribute('aria-valuenow', '420')
  unmount()
  render(<App api={fakeApi()} />)
  expect(screen.getByRole('separator', { name: 'Resize sidebar' })).toHaveAttribute(
    'aria-valuenow',
    '420'
  )
})

test('sidebar width: dragging the separator', () => {
  render(<App api={fakeApi()} />)
  const sep = screen.getByRole('separator', { name: 'Resize sidebar' })
  fireEvent.pointerDown(sep, { clientX: 260, pointerId: 1 })
  fireEvent.pointerMove(sep, { clientX: 300, pointerId: 1 })
  fireEvent.pointerUp(sep, { clientX: 300, pointerId: 1 })
  expect(sep).toHaveAttribute('aria-valuenow', '300')
  fireEvent.pointerDown(sep, { clientX: 300, pointerId: 1 })
  fireEvent.pointerMove(sep, { clientX: 10, pointerId: 1 })
  fireEvent.pointerUp(sep, { clientX: 10, pointerId: 1 })
  expect(sep).toHaveAttribute('aria-valuenow', '200')
})

test('title bar: hiding the sidebar frees its space; a running session shows a spinner', async () => {
  const api = fakeApi()
  let emit: (e: ManagerEvent) => void = () => {}
  api.onEvent.mockImplementation((cb: (e: ManagerEvent) => void) => {
    emit = cb
    return () => {}
  })
  api.listSessions.mockResolvedValue([LIST[0]])
  api.loadSession.mockResolvedValue({ sessionId: 's1', configOptions: [] })
  const { container } = render(<App api={api} />)
  await userEvent.click(await screen.findByRole('button', { name: /Alpha parser/ }))
  const bar = screen.getByRole('banner')
  expect(within(bar).queryByRole('img', { name: 'Running' })).toBeNull()
  act(() => emit({ sessionId: 's1', type: 'host', event: { kind: 'turn_start', text: 'go' } }))
  expect(within(bar).getByRole('img', { name: 'Running' })).toBeInTheDocument()

  expect(container.querySelector('.app')).not.toHaveClass('no-sidebar')
  await userEvent.click(within(bar).getByRole('button', { name: 'Hide sidebar' }))
  expect(container.querySelector('.app')).toHaveClass('no-sidebar')
})

test('organize from the existing menu, filter by tag and launch global entries only', async () => {
  const api = fakeApi()
  api.listSessions.mockResolvedValue(LIST)
  const onApp = vi.fn()
  const app = {
    id: 'main',
    server: 'demo',
    surface: 'global' as const,
    title: 'Project board',
    tool: 'open'
  }
  render(
    <Sidebar
      api={api}
      activeId={null}
      onOpen={vi.fn()}
      apps={[app, { ...app, id: 'side', surface: 'aux_pane', title: 'Pane' }]}
      onApp={onApp}
    />
  )
  await screen.findByText('Alpha parser')
  await userEvent.click(screen.getByRole('button', { name: 'Project board' }))
  expect(onApp).toHaveBeenCalledWith(app)
  expect(screen.queryByText('Pane')).toBeNull()
  fireEvent.contextMenu(screen.getByText('Alpha parser'))
  await userEvent.click(screen.getByRole('menuitem', { name: 'Tags and group' }))
  await userEvent.type(screen.getByLabelText('Tags'), 'visual，QA')
  await userEvent.type(screen.getByLabelText('Group'), 'Release')
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  expect(api.changeConversation).toHaveBeenCalledWith('s1', {
    conversationGroupId: 'Release',
    tags: ['visual', 'QA']
  })
  expect(await screen.findByText('Release')).toBeInTheDocument()
  await userEvent.type(screen.getByRole('searchbox'), 'visual')
  expect(screen.queryByText('Beta docs')).toBeNull()
  expect(screen.getByText('Alpha parser')).toBeInTheDocument()
})
