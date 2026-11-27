import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Chat } from '../../src/renderer/src/components/Chat'
import { PermissionCard } from '../../src/renderer/src/components/PermissionCard'
import { PlanBox } from '../../src/renderer/src/components/PlanBox'
import { TitleBar } from '../../src/renderer/src/components/TitleBar'
import { Welcome } from '../../src/renderer/src/components/Welcome'
import { applyHostEvent, emptyView } from '../../src/shared/transcript'
import type { TranscriptItem } from '../../src/shared/types'
import { fakeApi, fx } from './helpers'

type PermissionItem = Extract<TranscriptItem, { type: 'permission' }>

const permission = (): PermissionItem => ({
  type: 'permission',
  id: 'p1',
  params: fx('permission-write.json')
})

test('permission card names the action and file, not agy’s raw "File /long/path" title', () => {
  render(<PermissionCard item={permission()} sessionId="s1" api={fakeApi()} />)
  const card = screen.getByTestId('permission-card')
  expect(within(card).getByText('Write out.txt')).toBeInTheDocument()
  expect(within(card).queryByText(/^File C:/)).toBeNull()
  // full path stays visible, once
  expect(within(card).getAllByText(/phase1-probe[\\/]cwd[\\/]out\.txt$/)).toHaveLength(1)
})

test('diffs render line by line with +/- markers', () => {
  const item = permission()
  item.params.toolCall.content = [
    { type: 'diff', path: 'C:\\w\\a.txt', oldText: 'one\ntwo', newText: 'one\nTWO' }
  ]
  render(<PermissionCard item={item} sessionId="s1" api={fakeApi()} />)
  const card = screen.getByTestId('permission-card')
  expect(within(card).getByText('Edit a.txt')).toBeInTheDocument()
  const del = card.querySelectorAll('.diff-line.del')
  const add = card.querySelectorAll('.diff-line.add')
  expect([...del].map((l) => l.textContent)).toEqual(['one', 'two'])
  expect([...add].map((l) => l.textContent)).toEqual(['one', 'TWO'])
})

test('command approvals are titled "Run command"', () => {
  const item = permission()
  item.params.toolCall = {
    ...item.params.toolCall,
    kind: 'execute',
    name: 'run_command',
    title: 'echo M1_OK',
    args: { CommandLine: 'echo M1_OK' },
    content: []
  }
  render(<PermissionCard item={item} sessionId="s1" api={fakeApi()} />)
  expect(screen.getByText('Run command')).toBeInTheDocument()
  expect(screen.getByText('echo M1_OK')).toBeInTheDocument()
})

test('plan box shows progress and can be collapsed', async () => {
  let v = applyHostEvent(emptyView('s1'), { kind: 'turn_start', text: 'go' })
  v = applyHostEvent(v, {
    kind: 'plan',
    steps: [
      { content: 'Read', status: 'completed' },
      { content: 'Split', status: 'in_progress' },
      { content: 'Test', status: 'pending' }
    ]
  })
  render(<PlanBox view={v} sessionId="s1" api={fakeApi()} />)
  const head = screen.getByRole('button', { name: /1 of 3 done/ })
  expect(screen.getByText('Split')).toBeInTheDocument()
  await userEvent.click(head)
  expect(head).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByText('Read')).toBeNull()
  // collapsed still names the current step
  expect(head).toHaveTextContent('Split')
})

test('working indicator counts elapsed seconds', () => {
  vi.useFakeTimers()
  try {
    const v = applyHostEvent(emptyView('s1'), { kind: 'turn_start', text: 'go' })
    render(<Chat view={v} mode="normal" api={fakeApi()} />)
    expect(screen.getByLabelText('Working')).toHaveTextContent(/^Working…$/)
    act(() => {
      vi.advanceTimersByTime(12_000)
    })
    expect(screen.getByLabelText('Working')).toHaveTextContent('Working… 12s')
  } finally {
    vi.useRealTimers()
  }
})

test('welcome offers recent project folders from the session list', async () => {
  const api = fakeApi()
  api.listSessions.mockResolvedValue([
    { sessionId: 'a', cwd: 'E:\\proj-a', updatedAt: '2026-11-26T10:00:00Z' },
    { sessionId: 'b', cwd: 'E:/proj-b', updatedAt: '2026-11-26T11:00:00Z' },
    { sessionId: 'c', cwd: '/E:/proj-a', updatedAt: '2026-11-20T11:00:00Z' },
    { sessionId: 'd', cwd: 'C:\\agy-home', inProject: false }
  ])
  render(<Welcome api={api} onCreated={vi.fn()} />)
  const recent = await screen.findByRole('group', { name: 'Recent folders' })
  const chips = within(recent).getAllByRole('button')
  expect(chips.map((c) => c.textContent)).toEqual(['proj-b', 'proj-a'])
  await userEvent.click(chips[1])
  expect(screen.getByRole('button', { name: 'Folder: proj-a' })).toBeInTheDocument()
  expect(chips[1]).toHaveAttribute('aria-pressed', 'true')
})

test('title bar shows the three transcript views side by side, each explained', async () => {
  const onMode = vi.fn()
  render(
    <TitleBar sidebarOpen onToggleSidebar={vi.fn()} mode="normal" onModeChange={onMode} title="t" />
  )
  const group = screen.getByRole('radiogroup', { name: 'Transcript view' })
  const radios = within(group).getAllByRole('radio')
  expect(radios.map((r) => r.textContent)).toEqual(['Normal', 'Thinking', 'Verbose'])
  expect(radios[0]).toHaveAttribute('aria-checked', 'true')
  expect(radios[2]).toHaveAttribute('title', expect.stringMatching(/tool call/i))
  await userEvent.click(radios[2])
  expect(onMode).toHaveBeenCalledWith('verbose')
})
