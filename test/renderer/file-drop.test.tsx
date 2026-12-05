import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { Chat } from '../../src/renderer/src/components/Chat'
import { Composer } from '../../src/renderer/src/components/Composer'
import { Welcome } from '../../src/renderer/src/components/Welcome'
import { fakeApi, turn1View } from './helpers'

const txt = (name = 'notes.txt'): File => new File(['hello'], name, { type: 'text/plain' })
const files = (list: File[] = []) => ({ dataTransfer: { types: ['Files'], files: list } })
const VEIL = 'Drop to add to the message'

function session() {
  const api = fakeApi()
  const view = turn1View()
  render(
    <main className="main">
      <Chat view={view} mode="normal" api={api} />
      <Composer view={view} sessionId="s1" api={api} queue={[]} />
    </main>
  )
  return { api, chat: document.querySelector('.chat') as HTMLElement }
}

test('dragging files over the chat shows the drop veil; dropping there attaches them', async () => {
  const { chat } = session()
  expect(screen.queryByText(VEIL)).toBeNull()
  fireEvent.dragEnter(chat, files())
  expect(screen.getByText(VEIL)).toBeInTheDocument()
  // moving between children of the zone keeps it up
  fireEvent.dragEnter(chat.querySelector('.column')!, files())
  fireEvent.dragLeave(chat, files())
  expect(screen.getByText(VEIL)).toBeInTheDocument()
  await act(async () => {
    fireEvent.drop(chat, files([txt()]))
  })
  expect(screen.queryByText(VEIL)).toBeNull()
  const tray = screen.getByRole('list', { name: 'Attachments' })
  expect(within(tray).getByText('notes.txt')).toBeInTheDocument()
})

test('leaving the window hides the veil', () => {
  const { chat } = session()
  fireEvent.dragEnter(chat, files())
  fireEvent.dragLeave(chat, files())
  expect(screen.queryByText(VEIL)).toBeNull()
})

test('dragging text, or a queued message, shows no veil', () => {
  const { chat } = session()
  fireEvent.dragEnter(chat, { dataTransfer: { types: ['text/plain'], files: [] } })
  expect(screen.queryByText(VEIL)).toBeNull()
})

test('the welcome screen shows the veil over its input box', () => {
  render(<Welcome api={fakeApi()} onCreated={vi.fn()} />)
  const box = screen.getByTestId('composer')
  fireEvent.dragEnter(box, files())
  const veil = screen.getByText(VEIL).closest('.drop-veil')
  expect(veil?.parentElement).toBe(box)
})
