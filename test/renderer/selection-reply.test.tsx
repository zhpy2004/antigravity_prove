import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { applyHostEvent, applyUpdate, emptyView } from '../../src/shared/transcript'
import type { SessionView } from '../../src/shared/types'
import { Chat } from '../../src/renderer/src/components/Chat'
import { Composer } from '../../src/renderer/src/components/Composer'
import { clearReplies } from '../../src/renderer/src/replies-store'
import { withReplies } from '../../src/shared/reply-blocks'
import { fakeApi } from './helpers'

const REPLY = 'integration 要不要合进 main，取决于你是否还要做插件验收。'

function view(): SessionView {
  let v = applyHostEvent(emptyView('s1'), { kind: 'turn_start', text: 'what next' })
  v = applyUpdate(v, {
    sessionUpdate: 'agent_message_chunk',
    content: { type: 'text', text: REPLY }
  })
  return { ...v, running: false }
}

function setup() {
  const api = fakeApi()
  const v = view()
  render(
    <main className="main">
      <Chat view={v} mode="normal" api={api} />
      <Composer view={v} sessionId="s1" api={api} queue={[]} />
    </main>
  )
  return api
}

/** Selects `text` inside the agent reply with the real (jsdom) selection API. */
function selectInReply(text: string): void {
  const p = document.querySelector('.msg.agent p') as HTMLElement
  const node = p.firstChild as Text
  const at = node.data.indexOf(text)
  const range = document.createRange()
  range.setStart(node, at)
  range.setEnd(node, at + text.length)
  const sel = window.getSelection()!
  sel.removeAllRanges()
  sel.addRange(range)
}

afterEach(() => {
  window.getSelection()?.removeAllRanges()
  clearReplies('s1')
})

test('selecting text in a reply offers Reply; the comment box puts a reply card in the composer', async () => {
  const api = setup()
  selectInReply('integration 要不要合进 main')
  fireEvent.mouseUp(document.querySelector('.msg.agent')!)
  await userEvent.click(await screen.findByRole('button', { name: 'Reply' }))

  const box = screen.getByRole('dialog', { name: 'Reply to the selected text' })
  expect(box).toHaveTextContent('integration 要不要合进 main')
  const input = within(box).getByRole('textbox', { name: 'Write a reply' })
  expect(input).toHaveFocus()
  await userEvent.type(input, '先不合{Enter}')
  expect(screen.queryByRole('dialog')).toBeNull()

  const cards = screen.getByRole('list', { name: 'Replies' })
  const card = within(cards).getByRole('listitem')
  expect(card).toHaveTextContent('integration 要不要合进 main')
  expect(card).toHaveTextContent('先不合')
  // the message box gets the focus back, the card goes out with the next message
  const message = screen.getByRole('textbox', { name: 'Message' })
  expect(message).toHaveFocus()
  await userEvent.type(message, '其他照旧{Enter}')
  await waitFor(() => expect(api.send).toHaveBeenCalled())
  expect(api.send.mock.calls[0][1]).toBe(
    withReplies([{ quote: 'integration 要不要合进 main', text: '先不合' }], '其他照旧')
  )
  await waitFor(() => expect(screen.queryByRole('list', { name: 'Replies' })).toBeNull())
})

test('a reply card alone can be sent, removed, or reopened to edit', async () => {
  const api = setup()
  selectInReply('插件验收')
  fireEvent.mouseUp(document.querySelector('.msg.agent')!)
  await userEvent.click(await screen.findByRole('button', { name: 'Reply' }))
  await userEvent.type(screen.getByRole('textbox', { name: 'Write a reply' }), '还要{Enter}')

  await userEvent.click(screen.getByRole('button', { name: 'Edit reply' }))
  const input = screen.getByRole('textbox', { name: 'Write a reply' })
  expect(input).toHaveValue('还要')
  await userEvent.clear(input)
  await userEvent.type(input, '还要，明天做{Enter}')
  expect(screen.getByRole('list', { name: 'Replies' })).toHaveTextContent('还要，明天做')

  expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled()
  await userEvent.click(screen.getByRole('button', { name: 'Remove reply' }))
  expect(screen.queryByRole('list', { name: 'Replies' })).toBeNull()
  expect(api.send).not.toHaveBeenCalled()
})

test('Esc or a press elsewhere closes the box without adding anything', async () => {
  setup()
  selectInReply('插件验收')
  fireEvent.mouseUp(document.querySelector('.msg.agent')!)
  await userEvent.click(await screen.findByRole('button', { name: 'Reply' }))
  await userEvent.type(screen.getByRole('textbox', { name: 'Write a reply' }), 'draft{Escape}')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.queryByRole('list', { name: 'Replies' })).toBeNull()
})

test('the right-click menu starts with Reply and opens the same box', async () => {
  setup()
  selectInReply('插件验收')
  act(() => {
    fireEvent.contextMenu(document.querySelector('.msg.agent p')!, { clientX: 50, clientY: 50 })
  })
  const items = screen.getAllByRole('menuitem')
  expect(items[0]).toHaveTextContent('Reply')
  expect(items[1]).toHaveTextContent('Copy')
  await userEvent.click(items[0])
  expect(screen.getByRole('dialog', { name: 'Reply to the selected text' })).toHaveTextContent(
    '插件验收'
  )
})

test('selecting text in the user’s own message offers no Reply', () => {
  setup()
  const bubble = document.querySelector('.msg.user') as HTMLElement
  const range = document.createRange()
  range.selectNodeContents(bubble)
  window.getSelection()!.addRange(range)
  fireEvent.mouseUp(bubble)
  expect(screen.queryByRole('button', { name: 'Reply' })).toBeNull()
})

test('a sent message shows its replies as quotes, not as tags', () => {
  const text = withReplies(
    [{ quote: 'integration 要不要合进 main', text: '先不合' }],
    '其他照旧'
  )
  const v = applyHostEvent(emptyView('s1'), { kind: 'turn_start', text })
  render(<Chat view={{ ...v, running: false }} mode="normal" api={fakeApi()} />)
  const msg = document.querySelector('.msg.user') as HTMLElement
  expect(msg).not.toHaveTextContent('<reply>')
  expect(within(msg).getByText('integration 要不要合进 main')).toHaveClass('reply-quote')
  expect(msg).toHaveTextContent('先不合')
  expect(msg).toHaveTextContent('其他照旧')
})
