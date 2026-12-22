import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { applyHostEvent, emptyView } from '../../src/shared/transcript'
import type { SessionSummary } from '../../src/shared/types'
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
