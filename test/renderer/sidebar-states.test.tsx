import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Sidebar } from '../../src/renderer/src/components/Sidebar'
import { writeDraft, writeDraftAttachments } from '../../src/renderer/src/drafts'
import type { SessionStatus } from '../../src/renderer/src/store'
import type { SessionSummary } from '../../src/shared/types'
import { fakeApi } from './helpers'

const SESSIONS: SessionSummary[] = [
  {
    sessionId: 's-run',
    title: 'Runner',
    cwd: 'C:\\alpha\\repo-one',
    branch: 'feat/streaming',
    updatedAt: '2026-12-26T10:00:00Z'
  },
  {
    sessionId: 's-attn',
    title: 'Approval Wait',
    cwd: 'C:\\beta\\repo-two',
    updatedAt: '2026-12-26T12:00:00Z',
    labels: { tags: ['urgent'] }
  },
  {
    sessionId: 's-unread',
    title: 'Finished Task',
    cwd: 'C:\\alpha\\repo-one',
    updatedAt: '2026-12-26T11:00:00Z'
  },
  {
    sessionId: 's-exit',
    title: 'Crashed Worker',
    cwd: 'D:\\gamma\\service',
    updatedAt: '2026-12-26T09:00:00Z'
  },
  {
    sessionId: 's-idle',
    title: 'Idle Loaded',
    cwd: 'C:\\beta\\repo-two',
    updatedAt: '2026-12-26T08:00:00Z'
  }
]

test('renders all 4 distinct session states plus subtle loaded-in-memory ring', async () => {
  const api = fakeApi()
  api.listSessions.mockResolvedValue(SESSIONS)
  const statuses: Record<string, SessionStatus> = {
    's-run': 'running',
    's-attn': 'needs-attention',
    's-unread': 'unread-done',
    's-exit': 'exited'
  }
  render(
    <Sidebar
      api={api}
      activeId={null}
      onOpen={vi.fn()}
      sessionStatuses={statuses}
      loadedIds={['s-run', 's-attn', 's-idle']}
    />
  )
  await screen.findByText('Runner')

  const rowOf = (name: string): HTMLElement =>
    screen.getByRole('button', { name: new RegExp(name) }).closest('.sidebar-row')!

  expect(within(rowOf('Runner')).getByRole('img', { name: 'Running' })).toHaveClass('running')
  expect(within(rowOf('Approval Wait')).getByRole('img', { name: 'Needs attention' })).toHaveClass(
    'attention'
  )
  expect(within(rowOf('Finished Task')).getByRole('img', { name: 'Unread update' })).toHaveClass(
    'unread'
  )
  expect(within(rowOf('Crashed Worker')).getByRole('img', { name: 'Exited or error' })).toHaveClass(
    'exited'
  )
  expect(within(rowOf('Idle Loaded')).getByRole('img', { name: 'Loaded in memory' })).toHaveClass(
    'idle-loaded'
  )
})

test('loaded sessions offer explicit close action disabled when running or needing attention', async () => {
  const api = fakeApi()
  api.listSessions.mockResolvedValue(SESSIONS)
  const onCloseSession = vi.fn(async () => {})
  render(
    <Sidebar
      api={api}
      activeId={null}
      onOpen={vi.fn()}
      sessionStatuses={{ 's-run': 'running', 's-attn': 'needs-attention' }}
      loadedIds={['s-run', 's-attn', 's-idle']}
      onCloseSession={onCloseSession}
    />
  )
  await screen.findByText('Idle Loaded')

  expect(screen.getByRole('button', { name: 'Close session: Runner' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Close session: Approval Wait' })).toBeDisabled()
  expect(screen.queryByRole('button', { name: 'Close session: Finished Task' })).toBeNull()

  const closeIdle = screen.getByRole('button', { name: 'Close session: Idle Loaded' })
  expect(closeIdle).toBeEnabled()
  await userEvent.click(closeIdle)
  expect(onCloseSession).toHaveBeenCalledWith('s-idle')
  // Conversation stays in the list (not deleted or archived).
  expect(screen.getByText('Idle Loaded')).toBeInTheDocument()
  expect(api.archiveSession).not.toHaveBeenCalled()

  // Context menu exposes the same action.
  await userEvent.pointer({ keys: '[MouseRight]', target: screen.getByText('Idle Loaded') })
  await userEvent.click(screen.getByRole('menuitem', { name: 'Close session' }))
  expect(onCloseSession).toHaveBeenCalledTimes(2)
})

test('view toggle switches between By project and flat Recent with muted project subtitle and persists', async () => {
  const api = fakeApi()
  api.listSessions.mockResolvedValue(SESSIONS)
  const { unmount } = render(<Sidebar api={api} activeId={null} onOpen={vi.fn()} />)
  await screen.findByRole('heading', { name: 'repo-one' })

  const toggle = screen.getByRole('button', { name: 'Switch to Recent view' })
  await userEvent.click(toggle)

  expect(screen.queryByRole('heading', { name: 'repo-one' })).toBeNull()
  const items = screen.getAllByRole('button', {
    name: /Runner|Approval Wait|Finished Task|Crashed Worker|Idle Loaded/
  })
  expect(items.map((el) => el.querySelector('.item-title')?.textContent)).toEqual([
    'Approval Wait',
    'Finished Task',
    'Runner',
    'Crashed Worker',
    'Idle Loaded'
  ])
  expect(items[0].querySelector('.item-subtitle')?.textContent).toBe('repo-two')

  // Persisted across remount.
  unmount()
  render(<Sidebar api={api} activeId={null} onOpen={vi.fn()} />)
  await screen.findByRole('button', { name: 'Switch to By project view' })
  expect(screen.queryByRole('heading', { name: 'repo-one' })).toBeNull()
})

test('extended search matches title, folder path, Git branch, label, and draft cue', async () => {
  const api = fakeApi()
  api.listSessions.mockResolvedValue(SESSIONS)
  writeDraft('s-idle', 'wip note')
  render(<Sidebar api={api} activeId={null} onOpen={vi.fn()} />)
  await screen.findByText('Runner')

  const search = screen.getByRole('searchbox', { name: 'Filter sessions' })
  // Folder path
  await userEvent.type(search, 'gamma\\service')
  expect(screen.getByText('Crashed Worker')).toBeInTheDocument()
  expect(screen.queryByText('Runner')).toBeNull()

  // Git branch
  await userEvent.clear(search)
  await userEvent.type(search, 'feat/streaming')
  expect(screen.getByText('Runner')).toBeInTheDocument()
  expect(screen.queryByText('Crashed Worker')).toBeNull()

  // Label
  await userEvent.clear(search)
  await userEvent.type(search, 'urgent')
  expect(screen.getByText('Approval Wait')).toBeInTheDocument()
  expect(screen.queryByText('Runner')).toBeNull()

  // Draft keyword
  await userEvent.clear(search)
  await userEvent.type(search, 'draft')
  expect(screen.getByText('Idle Loaded')).toBeInTheDocument()
  expect(screen.queryByText('Runner')).toBeNull()
})

test('draft badge appears for unsent text or attachment drafts and updates live', async () => {
  const api = fakeApi()
  api.listSessions.mockResolvedValue(SESSIONS)
  render(<Sidebar api={api} activeId={null} onOpen={vi.fn()} />)
  await screen.findByText('Runner')

  expect(screen.queryByText('Draft')).toBeNull()

  act(() => {
    writeDraft('s-run', 'hello draft')
  })
  const runnerRow = screen.getByText('Runner').closest('.sidebar-row')!
  expect(within(runnerRow).getByText('Draft')).toBeInTheDocument()

  act(() => {
    writeDraft('s-run', '')
  })
  expect(within(runnerRow).queryByText('Draft')).toBeNull()

  act(() => {
    writeDraftAttachments('s-idle', [{ kind: 'file', path: 'C:\\a.ts', name: 'a.ts' }])
  })
  const idleRow = screen.getByText('Idle Loaded').closest('.sidebar-row')!
  expect(within(idleRow).getByText('Draft')).toBeInTheDocument()

  act(() => {
    writeDraftAttachments('s-idle', [])
  })
  expect(within(idleRow).queryByText('Draft')).toBeNull()
})
