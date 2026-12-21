import { act, render, screen, waitFor, within } from '@testing-library/react'
import App from '../../src/renderer/src/App'
import userEvent from '@testing-library/user-event'
import { Chat } from '../../src/renderer/src/components/Chat'
import { ContextCard } from '../../src/renderer/src/components/ContextCard'
import { Sidebar } from '../../src/renderer/src/components/Sidebar'
import { relativeTime } from '../../src/renderer/src/time'
import { applyHostEvent, applyUpdate, emptyView } from '../../src/shared/transcript'
import type { ManagerEvent } from '../../src/shared/types'
import { fakeApi, turn1View } from './helpers'

const NOW = Date.parse('2026-11-26T12:00:00Z')

test('relativeTime: now, minutes, hours, days, weeks', () => {
  expect(relativeTime('2026-11-26T11:59:40Z', NOW)).toBe('now')
  expect(relativeTime('2026-11-26T11:55:00Z', NOW)).toBe('5m')
  expect(relativeTime('2026-11-26T03:00:00Z', NOW)).toBe('9h')
  expect(relativeTime('2026-11-22T12:00:00Z', NOW)).toBe('4d')
  expect(relativeTime('2026-10-01T12:00:00Z', NOW)).toBe('8w')
  expect(relativeTime(undefined, NOW)).toBe('')
  expect(relativeTime('garbage', NOW)).toBe('')
})

test('sidebar rows show relative time and a running indicator', async () => {
  const api = fakeApi()
  api.listSessions.mockResolvedValue([
    {
      sessionId: 's1',
      title: 'Busy one',
      cwd: 'C:\\w',
      updatedAt: new Date(Date.now() - 2 * 3600e3).toISOString()
    },
    { sessionId: 's2', title: 'Idle one', cwd: 'C:\\w' }
  ])
  const running = applyHostEvent(emptyView('s1'), { kind: 'turn_start', text: 'x' })
  render(<Sidebar api={api} activeId="s1" onOpen={vi.fn()} views={{ s1: running }} />)
  const busy = await screen.findByRole('button', { name: /Busy one/ })
  expect(within(busy).getByText('2h')).toBeInTheDocument()
  expect(within(busy).getByLabelText('Running')).toBeInTheDocument()
  expect(
    within(screen.getByRole('button', { name: /Idle one/ })).queryByLabelText('Running')
  ).toBeNull()
})

test('sidebar groups collapse and expand', async () => {
  const api = fakeApi()
  api.listSessions.mockResolvedValue([{ sessionId: 's1', title: 'Alpha', cwd: 'C:\\w' }])
  render(<Sidebar api={api} activeId={null} onOpen={vi.fn()} />)
  const header = await screen.findByRole('button', { name: 'w' })
  expect(header).toHaveAttribute('aria-expanded', 'true')
  await userEvent.click(header)
  expect(header).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByRole('button', { name: /Alpha/ })).toBeNull()
  await userEvent.click(header)
  expect(screen.getByRole('button', { name: /Alpha/ })).toBeInTheDocument()
})

test('sidebar New session calls onNew when given', async () => {
  const api = fakeApi()
  const onNew = vi.fn()
  render(<Sidebar api={api} activeId={null} onOpen={vi.fn()} onNew={onNew} />)
  await userEvent.click(screen.getByRole('button', { name: 'New session' }))
  expect(onNew).toHaveBeenCalled()
  expect(api.pickFolder).not.toHaveBeenCalled()
})

test('a tool row expands on click in work details', async () => {
  render(<Chat view={turn1View()} api={fakeApi()} />)
  await userEvent.click(screen.getByRole('button', { name: 'Work details' }))
  const row = screen.getAllByTestId('tool-row')[2]
  const toggle = within(row).getByRole('button')
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(row.textContent).not.toContain('SHELL_OK')
  await userEvent.click(toggle)
  expect(toggle).toHaveAttribute('aria-expanded', 'true')
  expect(row.textContent).toContain('SHELL_OK')
})

test('Context card collapses from its header', async () => {
  render(<ContextCard usage={{ used: 10676, size: 1048576 }} sessionId="s1" api={fakeApi()} />)
  const head = screen.getByRole('button', { name: /Context · 1%/ })
  expect(head).toHaveAttribute('aria-expanded', 'false')
  await userEvent.click(head)
  expect(head).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByText('10.7K / 1M tokens')).toBeInTheDocument()
  await userEvent.click(head)
  expect(head).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByText('10.7K / 1M tokens')).toBeNull()
})

test('sidebar says it is loading until the first list arrives', async () => {
  const api = fakeApi()
  let finish: (l: never[]) => void = () => {}
  api.listSessions.mockImplementation(() => new Promise((r) => (finish = r)))
  render(<Sidebar api={api} activeId={null} onOpen={vi.fn()} />)
  expect(screen.getByText('Loading sessions…')).toBeInTheDocument()
  await act(async () => finish([]))
  expect(screen.queryByText('Loading sessions…')).toBeNull()
})

test('file tools without a summary read as "Read hello.txt" / "Edit out.txt", full path as tooltip', async () => {
  render(<Chat view={turn1View()} api={fakeApi()} />)
  await userEvent.click(screen.getByRole('button', { name: 'Work details' }))
  const [read, write] = screen.getAllByTestId('tool-row')
  expect(within(read).getByRole('button')).toHaveTextContent(/^Read hello\.txt/)
  expect(within(write).getByRole('button')).toHaveTextContent(/^Edit out\.txt/)
  expect(within(read).getByText('Read hello.txt')).toHaveAttribute(
    'title',
    expect.stringMatching(/^C:\\Users\\.*\\hello\.txt$/)
  )
})

test('host plan / wrap-up tool calls are hidden from the transcript even in work details', async () => {
  const v = applyUpdate(turn1View(), {
    sessionUpdate: 'tool_call',
    toolCallId: 'h1',
    name: 'mcp_agyhost_update_plan',
    kind: 'other',
    status: 'completed',
    title: 'Run mcp_agyhost_update_plan',
    args: { toolSummary: 'Update plan: write out.txt' }
  })
  render(<Chat view={v} api={fakeApi()} />)
  await userEvent.click(screen.getByRole('button', { name: 'Work details' }))
  expect(screen.queryByText('Update plan: write out.txt')).toBeNull()
  expect(screen.getAllByTestId('tool-row')).toHaveLength(4)
})

test('the session list is re-read when a turn ends (new sessions appear after their first message)', async () => {
  const api = fakeApi()
  let push: (e: ManagerEvent) => void = () => {}
  api.onEvent.mockImplementation((cb: (e: ManagerEvent) => void) => {
    push = cb
    return () => {}
  })
  api.listSessions.mockResolvedValue([{ sessionId: 's1', title: 'Probe', cwd: 'C:\\w' }])
  api.loadSession.mockResolvedValue({ sessionId: 's1', configOptions: [] })
  render(<App api={api} />)
  await userEvent.click(await screen.findByRole('button', { name: 'Probe' }))
  const before = api.listSessions.mock.calls.length
  act(() => push({ sessionId: 's1', type: 'host', event: { kind: 'turn_start', text: 'x' } }))
  act(() =>
    push({
      sessionId: 's1',
      type: 'host',
      event: { kind: 'turn_end', result: { stopReason: 'end_turn' } }
    })
  )
  await waitFor(() => expect(api.listSessions.mock.calls.length).toBeGreaterThan(before))
})
