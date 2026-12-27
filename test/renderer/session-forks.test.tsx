import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { applyHostEvent, emptyView } from '../../src/shared/transcript'
import type { SessionSummary } from '../../src/shared/types'
import { Composer } from '../../src/renderer/src/components/Composer'
import { ForkProvider } from '../../src/renderer/src/components/SessionForks'
import { Chat } from '../../src/renderer/src/components/Chat'
import { fakeApi } from './helpers'

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
})

function setup() {
  const api = fakeApi(),
    user = userEvent.setup(),
    onCreated = vi.fn(),
    onOpen = vi.fn(),
    select = vi.fn()
  const rows: SessionSummary[] = [
    { sessionId: 'main', title: 'Report', cwd: 'C:\\w' },
    { sessionId: 'existing', title: 'First attempt', fork: { parent: 'main', turn: 1 } },
    { sessionId: 'nested', title: 'Second attempt', fork: { parent: 'existing', turn: 1 } }
  ]
  const view = emptyView('main', {
    running: true,
    items: [
      { type: 'user', id: 'u1', text: 'First question' },
      { type: 'agent', id: 'a1', text: 'Completed reply' },
      { type: 'user', id: 'u2', text: 'Another question' },
      { type: 'agent', id: 'a2', text: 'Streaming reply' }
    ]
  })
  const show = (current = view) => (
    <ForkProvider {...{ api, select, onOpen, onCreated, rows }} view={current}>
      <Chat api={api} view={current} />
    </ForkProvider>
  )
  const rendered = render(show())
  return { api, user, onCreated, onOpen, select, view, show, rendered }
}

test('only a final reply offers a fork, rejects duplicate names, and passes only id, turn and title', async () => {
  const { api, user, onCreated, onOpen } = setup()
  const button = screen.getByRole('button', { name: 'Fork from here' })
  await user.click(button)
  const dialog = screen.getByRole('dialog')
  const name = within(dialog).getByRole('textbox')
  expect(name).toHaveValue('Report · Fork 2')
  await user.clear(name)
  await user.type(name, 'First attempt')
  expect(within(dialog).getByRole('button', { name: 'Create and open' })).toBeDisabled()
  await user.clear(name)
  await user.type(name, 'New direction{Enter}')
  expect(api.forkSession).toHaveBeenCalledWith('main', 1, 'New direction')
  expect(onCreated).toHaveBeenCalledWith(
    expect.objectContaining({ title: 'New direction', fork: { parent: 'main', turn: 1 } })
  )
  expect(onOpen).toHaveBeenCalledWith({ sessionId: 'fork', configOptions: [] }, 'C:\\w')
  expect(api.send).not.toHaveBeenCalled()
})

test('the branch tree opens nested children and a branch links back to the correct parent', async () => {
  const { user, select, rendered, show } = setup()
  await user.click(screen.getByRole('button', { name: '1 branch' }))
  const list = screen.getByRole('dialog')
  expect(within(list).getByText('First attempt')).toBeInTheDocument()
  await user.click(within(list).getByText('Second attempt'))
  expect(select).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'nested' }))
  // The branch history can arrive before the sidebar has listed the new session.
  const child = applyHostEvent(emptyView('unlisted'), {
    kind: 'fork_history',
    title: 'First attempt',
    fork: { parent: 'main', turn: 1 },
    turns: [{ user: 'First question', assistant: 'Completed reply' }]
  })
  rendered.rerender(show(child))
  await user.click(screen.getByRole('button', { name: /Forked from.*Report/ }))
  expect(select).toHaveBeenLastCalledWith(expect.objectContaining({ sessionId: 'main' }))
})

test('a refused fork keeps the name and the original conversation open for retry', async () => {
  const { user, api, onOpen } = setup()
  api.forkSession.mockRejectedValueOnce(Error('FORK_SIZE'))
  await user.click(screen.getByRole('button', { name: 'Fork from here' }))
  await user.click(screen.getByRole('button', { name: 'Create and open' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('earlier reply')
  expect(screen.getByRole('textbox')).toHaveValue('Report · Fork 2')
  expect(onOpen).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

test('latest completed turn uses native fork dialog with optional worktree while earlier turns show summary-based excerpt label', async () => {
  const api = fakeApi()
  api.forkSession.mockResolvedValue({
    init: { sessionId: 'native-child', configOptions: [] },
    cwd: 'C:\\wt-new',
    mode: 'native'
  })
  const user = userEvent.setup()
  const onCreated = vi.fn()
  const onOpen = vi.fn()
  const view = emptyView('main', {
    cwd: 'C:\\w',
    running: false,
    items: [
      { type: 'user', id: 'u1', text: 'First question' },
      { type: 'agent', id: 'a1', text: 'First answer' },
      { type: 'user', id: 'u2', text: 'Second question' },
      { type: 'agent', id: 'a2', text: 'Second answer' }
    ]
  })
  render(
    <ForkProvider
      api={api}
      view={view}
      rows={[{ sessionId: 'main', title: 'Report', cwd: 'C:\\w' }]}
      select={vi.fn()}
      onOpen={onOpen}
      onCreated={onCreated}
      canForkNative
      inRepo
    >
      <Chat api={api} view={view} />
    </ForkProvider>
  )
  const buttons = screen.getAllByRole('button', { name: 'Fork from here' })
  // Earlier mid-session turn -> summary-based excerpt notice, no worktree toggle.
  await user.click(buttons[0])
  let dialog = screen.getByRole('dialog')
  expect(within(dialog).getByText(/Summary-based fork/i)).toBeInTheDocument()
  expect(within(dialog).getByText(/Workspace files are untouched/i)).toBeInTheDocument()
  expect(within(dialog).queryByRole('checkbox', { name: /Git worktree/i })).toBeNull()
  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))

  // Latest completed turn -> native ACP session/fork with optional Git worktree checkbox.
  await user.click(buttons[1])
  dialog = screen.getByRole('dialog')
  expect(within(dialog).getByText(/native ACP session\/fork/i)).toBeInTheDocument()
  const wt = within(dialog).getByRole('checkbox', { name: /Git worktree/i })
  await user.click(wt)
  await user.click(within(dialog).getByRole('button', { name: 'Create and open' }))
  expect(api.forkSession).toHaveBeenCalledWith('main', 2, 'Report · Fork 1', { worktree: true })
  expect(onCreated).toHaveBeenCalledWith(
    expect.objectContaining({
      sessionId: 'native-child',
      cwd: 'C:\\wt-new',
      fork: { parent: 'main', turn: 2, mode: 'native' }
    })
  )
})

test('user-message Edit and fork resend prefills composer with non-destructive summary fork banner and branches via excerpt mode', async () => {
  const api = fakeApi()
  api.forkSession.mockResolvedValue({
    init: { sessionId: 'resend-child', configOptions: [] },
    cwd: 'C:\\w',
    mode: 'excerpt'
  })
  const user = userEvent.setup()
  const onCreated = vi.fn()
  const onOpen = vi.fn()
  const view = emptyView('main', {
    cwd: 'C:\\w',
    running: false,
    items: [
      { type: 'user', id: 'u1', text: 'First question' },
      { type: 'agent', id: 'a1', text: 'First answer' },
      { type: 'user', id: 'u2', text: 'Second question' },
      { type: 'agent', id: 'a2', text: 'Second answer' }
    ]
  })
  render(
    <ForkProvider
      api={api}
      view={view}
      rows={[{ sessionId: 'main', title: 'Report', cwd: 'C:\\w' }]}
      select={vi.fn()}
      onOpen={onOpen}
      onCreated={onCreated}
      canForkNative
    >
      <Chat api={api} view={view} />
      <Composer view={view} sessionId="main" api={api} queue={[]} />
    </ForkProvider>
  )
  const resendBtns = screen.getAllByRole('button', { name: 'Edit and fork resend' })
  await user.click(resendBtns[1])
  const box = screen.getByRole('textbox', { name: 'Message' })
  expect(box).toHaveValue('Second question')
  expect(
    screen.getByText(/Summary-based fork from turn 1 — workspace files are untouched/i)
  ).toBeInTheDocument()

  await user.type(box, ' refined{Enter}')
  expect(api.forkSession).toHaveBeenCalledWith('main', 1, 'Report · Fork 1', { mode: 'excerpt' })
  expect(onOpen).toHaveBeenCalledWith({ sessionId: 'resend-child', configOptions: [] }, 'C:\\w')
  expect(api.send).toHaveBeenCalledWith('resend-child', 'Second question refined')
})

test('ForkDialog treats an earlier reply followed by an unanswered user turn as excerpt fallback and shows isolated-worktree scope when checkbox is checked', async () => {
  const api = fakeApi()
  const user = userEvent.setup()

  // Turn 1 has agent reply, Turn 2 has only a user message (failed/interrupted)
  const interruptedView = emptyView('main', {
    cwd: 'C:\\w',
    running: false,
    items: [
      { type: 'user', id: 'u1', text: 'First' },
      { type: 'agent', id: 'a1', text: 'Reply 1' },
      { type: 'user', id: 'u2', text: 'Interrupted prompt' }
    ]
  })
  const { unmount } = render(
    <ForkProvider
      api={api}
      view={interruptedView}
      rows={[{ sessionId: 'main', title: 'Report', cwd: 'C:\\w' }]}
      select={vi.fn()}
      onOpen={vi.fn()}
      onCreated={vi.fn()}
      canForkNative
      inRepo
    >
      <Chat api={api} view={interruptedView} />
    </ForkProvider>
  )
  await user.click(screen.getByRole('button', { name: 'Fork from here' }))
  expect(
    screen.getByText(/Summary-based fork using text excerpts from the first 1 turns/i)
  ).toBeInTheDocument()
  expect(screen.queryByRole('checkbox', { name: 'Create a new Git worktree' })).toBeNull()
  unmount()

  // Native tip fork with inRepo + unchecked -> shared; checked -> isolated worktree text
  const tipView = emptyView('main2', {
    cwd: 'C:\\w',
    running: false,
    items: [
      { type: 'user', id: 'u1', text: 'First' },
      { type: 'agent', id: 'a1', text: 'Reply 1' }
    ]
  })
  render(
    <ForkProvider
      api={api}
      view={tipView}
      rows={[{ sessionId: 'main2', title: 'Tip', cwd: 'C:\\w' }]}
      select={vi.fn()}
      onOpen={vi.fn()}
      onCreated={vi.fn()}
      canForkNative
      inRepo
    >
      <Chat api={api} view={tipView} />
    </ForkProvider>
  )
  await user.click(screen.getByRole('button', { name: 'Fork from here' }))
  expect(screen.getByText(/Both conversations share files/i)).toBeInTheDocument()
  await user.click(screen.getByRole('checkbox', { name: 'Create a new Git worktree' }))
  expect(screen.getByText(/A new worktree starts from the current branch/i)).toBeInTheDocument()
})
