import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '../../src/renderer/src/App'
import { Sidebar } from '../../src/renderer/src/components/Sidebar'
import type { SessionInit } from '../../src/shared/types'
import { fakeApi } from './helpers'

const SESSIONS = [
  { sessionId: 'a', title: 'Alpha', cwd: 'E:\\demo-workspace' },
  { sessionId: 'b', title: 'Beta', cwd: '/E%3A/demo-workspace' },
  { sessionId: 'c', title: 'Gamma', cwd: '/D%3A/sample-notes' }
]

test('one group per folder whatever spelling agy used; header is the folder name', async () => {
  const api = fakeApi()
  api.listSessions.mockResolvedValue(SESSIONS)
  render(<Sidebar api={api} activeId={null} onOpen={vi.fn()} />)
  await screen.findByRole('button', { name: 'Alpha' })
  const headers = screen.getAllByRole('heading').map((h) => h.textContent)
  expect(headers).toEqual(['demo-workspace', 'sample-notes'])
  expect(screen.getByRole('heading', { name: 'demo-workspace' })).toHaveAttribute(
    'title',
    'E:\\demo-workspace'
  )
})

test('loading uses the normalized native cwd', async () => {
  const api = fakeApi()
  api.listSessions.mockResolvedValue(SESSIONS)
  render(<Sidebar api={api} activeId={null} onOpen={vi.fn()} />)
  await userEvent.click(await screen.findByRole('button', { name: 'Gamma' }))
  expect(api.loadSession).toHaveBeenCalledWith('c', 'D:\\sample-notes')
})

test('clicking a session opens it at once with a loading state; a second click does not reload', async () => {
  const api = fakeApi()
  api.listSessions.mockResolvedValue(SESSIONS)
  let finish: (init: SessionInit) => void = () => {}
  api.loadSession.mockImplementation(() => new Promise<SessionInit>((r) => (finish = r)))
  render(<App api={api} />)
  const item = await screen.findByRole('button', { name: 'Gamma' })
  await userEvent.click(item)
  expect(screen.getByText('Loading session…')).toBeInTheDocument()
  expect(screen.getByRole('banner')).toHaveTextContent('Gamma')
  await userEvent.click(item)
  expect(api.loadSession).toHaveBeenCalledTimes(1)
  await act(async () => finish({ sessionId: 'c', configOptions: [] }))
  expect(screen.queryByText('Loading session…')).toBeNull()
  expect(
    within(screen.getByTestId('composer-controls')).getByText('sample-notes')
  ).toBeInTheDocument()
})

test('a failed load is reported inside that session, not as a sidebar banner', async () => {
  const api = fakeApi()
  api.listSessions.mockResolvedValue(SESSIONS)
  api.loadSession.mockRejectedValue(new Error('Session c is already being loaded'))
  render(<App api={api} />)
  await userEvent.click(await screen.findByRole('button', { name: 'Gamma' }))
  await waitFor(() =>
    expect(screen.getByText('Error: Session c is already being loaded')).toBeInTheDocument()
  )
  expect(screen.queryByText('Loading session…')).toBeNull()
  expect(within(screen.getByRole('navigation')).queryByRole('alert')).toBeNull()
})

test('an agent without load support can switch open chats but cannot start a history replay', async () => {
  const api = fakeApi()
  api.listSessions.mockResolvedValue(SESSIONS)
  const activate = vi.fn()
  const select = vi.fn()
  render(
    <Sidebar
      api={api}
      canLoadSession={false}
      openIds={['a']}
      activeId={null}
      onOpen={vi.fn()}
      onActivate={activate}
      onSelect={select}
    />
  )
  const old = await screen.findByRole('button', { name: 'Gamma' })
  expect(old).toHaveAttribute('aria-disabled', 'true')
  expect(old.title).toMatch(/cannot reload/)
  await userEvent.click(old)
  expect(select).not.toHaveBeenCalled()
  expect(api.loadSession).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: 'Alpha' }))
  expect(activate).toHaveBeenCalledWith('a')
})
