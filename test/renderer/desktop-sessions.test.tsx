import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '../../src/renderer/src/App'
import { Sidebar } from '../../src/renderer/src/components/Sidebar'
import type { SessionInit, SessionSummary } from '../../src/shared/types'
import { fakeApi } from './helpers'

const LIST: SessionSummary[] = [
  { sessionId: 'p', title: 'Red Panda', cwd: 'C:\\agy-home', source: 'desktop', inProject: false },
  { sessionId: 'n', title: 'Novel', cwd: '/d%3A/sample-notes', source: 'desktop', inProject: true },
  { sessionId: 'm', title: 'Mine', cwd: 'E:\\proj', source: 'app', inProject: true }
]

test('sessions without a project are listed last under Conversations', async () => {
  const api = fakeApi()
  api.listSessions.mockResolvedValue(LIST)
  render(<Sidebar api={api} activeId={null} onOpen={vi.fn()} />)
  await screen.findByRole('button', { name: 'Red Panda' })
  expect(screen.getAllByRole('heading').map((h) => h.textContent)).toEqual([
    'sample-notes',
    'proj',
    'Conversations'
  ])
})

test('a desktop-app session explains that agy cannot replay its history', async () => {
  const api = fakeApi()
  api.listSessions.mockResolvedValue(LIST)
  let finish: (i: SessionInit) => void = () => {}
  api.loadSession.mockImplementation(() => new Promise<SessionInit>((r) => (finish = r)))
  render(<App api={api} />)
  await userEvent.click(await screen.findByRole('button', { name: 'Novel' }))
  await act(async () => finish({ sessionId: 'n', configOptions: [] }))
  expect(screen.getByRole('note')).toHaveTextContent(/Antigravity desktop app/)
  expect(screen.getByRole('note')).toHaveTextContent(/history/i)
})

test('our own sessions show no such note', async () => {
  const api = fakeApi()
  api.listSessions.mockResolvedValue(LIST)
  api.loadSession.mockResolvedValue({ sessionId: 'm', configOptions: [] })
  render(<App api={api} />)
  await userEvent.click(await screen.findByRole('button', { name: 'Mine' }))
  expect(screen.queryByRole('note')).toBeNull()
})

test('worktree sessions group with their original folder and show the branch', async () => {
  const api = fakeApi()
  api.listSessions.mockResolvedValue([
    { sessionId: 'm', title: 'Mine', cwd: 'E:\\proj', source: 'app', inProject: true },
    {
      sessionId: 'w',
      title: 'In tree',
      cwd: 'E:\\proj\\.agy\\worktrees\\x',
      originFolder: 'e:/proj',
      branch: 'agy/x',
      worktree: 'ready',
      source: 'app',
      inProject: true
    }
  ])
  render(<Sidebar api={api} activeId={null} onOpen={vi.fn()} />)
  await screen.findByRole('button', { name: /In tree/ })
  expect(screen.getAllByRole('heading').map((h) => h.textContent)).toEqual(['proj'])
  expect(screen.getByRole('button', { name: /In tree/ })).toHaveTextContent('agy/x')
  expect(screen.getByRole('button', { name: /Mine/ })).not.toHaveTextContent('agy/')
})

test('a removed worktree row says it was cleaned up and still opens', async () => {
  const api = fakeApi()
  const onSelect = vi.fn()
  api.listSessions.mockResolvedValue([
    {
      sessionId: 'w',
      title: 'Gone',
      cwd: 'E:\\proj\\.agy\\worktrees\\x',
      originFolder: 'E:\\proj',
      branch: 'agy/x',
      worktree: 'removed',
      source: 'app',
      inProject: true
    }
  ])
  render(<Sidebar api={api} activeId={null} onOpen={vi.fn()} onSelect={onSelect} />)
  const row = await screen.findByRole('button', { name: /Gone/ })
  expect(row).toHaveTextContent('worktree cleaned up')
  await userEvent.click(row)
  expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'w' }))
})

test('"Loading sessions…" clears when a refresh overtakes the initial list', async () => {
  const api = fakeApi()
  let push: (e: import('../../src/shared/ipc-contract').HostBroadcast) => void = () => {}
  api.onHost.mockImplementation((cb: typeof push) => {
    push = cb
    return () => {}
  })
  let first: (l: SessionSummary[]) => void = () => {}
  api.listSessions.mockImplementationOnce(() => new Promise((r) => (first = r)))
  api.listSessions.mockResolvedValue(LIST)
  render(<Sidebar api={api} activeId={null} onOpen={vi.fn()} />)
  expect(screen.getByText('Loading sessions…')).toBeInTheDocument()
  await act(async () => push({ type: 'sessions' }))
  await screen.findByRole('button', { name: 'Mine' })
  expect(screen.queryByText('Loading sessions…')).toBeNull()
  await act(async () => first([]))
  expect(screen.getByRole('button', { name: 'Mine' })).toBeInTheDocument()
})
