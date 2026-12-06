import { fireEvent, render, screen, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import { Chat } from '../../src/renderer/src/components/Chat'
import { emptyView } from '../../src/shared/transcript'
import { withReplies } from '../../src/shared/reply-blocks'
import { fakeApi } from './helpers'

function conversation(sessionId = 'navigation') {
  return emptyView(sessionId, {
    items: [
      { type: 'user', id: 'a', text: withReplies([{ quote: 'old', text: 'quoted' }], 'First') },
      { type: 'thought', id: 'b', text: 'private reasoning' },
      { type: 'agent', id: 'c', text: 'Looking into it' },
      { type: 'notice', id: 'd', text: 'notice' },
      { type: 'agent', id: 'e', text: '**Result** here' },
      { type: 'user', id: 'f', text: 'Second' },
      { type: 'user', id: 'g', text: 'Third' },
      { type: 'agent', id: 'h', text: 'Last answer' }
    ]
  })
}

const navigation = () => screen.getByRole('navigation', { name: 'Conversation turns' })
const ticks = () => within(navigation()).getAllByRole('button', { name: /^Jump to turn/ })

test('one tick per prompt, with a clean preview of the answer from that turn only', async () => {
  const user = userEvent.setup()
  const api = fakeApi()
  const { rerender } = render(<Chat view={emptyView('empty')} mode="normal" api={api} />)
  expect(screen.queryByRole('navigation')).toBeNull()
  rerender(<Chat view={conversation()} mode="verbose" api={api} />)
  expect(ticks()).toHaveLength(3)
  expect(navigation().textContent).toBe('')
  await user.hover(ticks()[0])
  expect(navigation()).toHaveTextContent('First')
  expect(navigation()).toHaveTextContent('Result here')
  expect(navigation()).not.toHaveTextContent(/quoted|private reasoning|Last answer|\*\*/)
  await user.hover(ticks()[1])
  expect(navigation()).toHaveTextContent('Second')
  expect(navigation()).not.toHaveTextContent(/Result here|Last answer/)
  await user.unhover(ticks()[1])
  await waitFor(() => expect(navigation().textContent).toBe(''))
})

test('keyboard preview, Escape and session-scoped bookmarks', async () => {
  const user = userEvent.setup()
  const api = fakeApi()
  const { rerender } = render(<Chat view={conversation('one')} mode="normal" api={api} />)
  await user.hover(ticks()[1])
  await user.click(screen.getByRole('button', { name: 'Add bookmark' }))
  expect(screen.getByRole('button', { name: 'Remove bookmark' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await user.keyboard('{Escape}')
  expect(ticks()[1]).toHaveFocus()
  expect(navigation().textContent).toBe('')
  await user.keyboard('{ArrowDown}')
  expect(ticks()[2]).toHaveFocus()
  expect(navigation()).toHaveTextContent('Last answer')
  rerender(<Chat view={conversation('two')} mode="normal" api={api} />)
  expect(navigation().textContent).toBe('')
  await user.hover(ticks()[1])
  expect(screen.getByRole('button', { name: 'Add bookmark' })).toBeInTheDocument()
  rerender(<Chat view={conversation('one')} mode="normal" api={api} />)
  await user.hover(ticks()[1])
  await user.click(screen.getByRole('button', { name: 'Remove bookmark' }))
  expect(screen.getByRole('button', { name: 'Add bookmark' })).toBeInTheDocument()
})

test('the longest tick follows the pointer, with equal lengths restored on leave', async () => {
  const user = userEvent.setup()
  const items = Array.from({ length: 8 }, (_, i) => ({
    type: 'user' as const,
    id: String(i),
    text: 'Prompt ' + i
  }))
  render(<Chat view={emptyView('lengths', { items })} mode="normal" api={fakeApi()} />)
  const widths = () =>
    ticks().map((button) => parseFloat(button.querySelector('span')!.style.width))
  expect(widths()).toEqual(Array(8).fill(9))
  await user.hover(ticks()[4])
  expect(widths()).toEqual([9, 15, 21, 30, 39, 30, 21, 15])
  await user.hover(ticks()[3])
  expect(widths()).toEqual([15, 21, 30, 39, 30, 21, 15, 9])
  await user.unhover(ticks()[3])
  await waitFor(() => expect(widths()).toEqual(Array(8).fill(9)))
})

test('jump pauses following even before the first scroll event, and tracks reading position', async () => {
  const user = userEvent.setup()
  const api = fakeApi()
  const view = conversation()
  const { rerender } = render(<Chat view={view} mode="normal" api={api} />)
  const chat = screen.getByRole('log')
  Object.defineProperties(chat, { clientHeight: { value: 400 }, scrollHeight: { value: 1800 } })
  chat.scrollTop = 1400
  chat.scrollTo = vi.fn()
  vi.spyOn(chat.querySelector('.column')!, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(0, 24 - chat.scrollTop, 300, 1764)
  )
  const anchors = chat.querySelectorAll('.user-row')
  anchors.forEach((el, i) =>
    vi
      .spyOn(el, 'getBoundingClientRect')
      .mockImplementation(() => new DOMRect(0, 24 + i * 600 - chat.scrollTop, 300, 50))
  )
  const end = chat.querySelector('.column')!.lastElementChild!
  end.scrollIntoView = vi.fn()
  await user.click(ticks()[1])
  expect(chat.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 600 }))
  const next = {
    ...view,
    items: [...view.items, { type: 'agent' as const, id: 'more', text: 'New output' }]
  }
  rerender(<Chat view={next} mode="normal" api={api} />)
  expect(end.scrollIntoView).not.toHaveBeenCalled()
  chat.scrollTop = 600
  fireEvent.scroll(chat)
  expect(ticks()[1]).toHaveAttribute('aria-current', 'location')
  chat.scrollTop = 20
  fireEvent.scroll(chat)
  expect(ticks()[0]).toHaveAttribute('aria-current', 'location')
  await user.click(screen.getByRole('button', { name: 'Back to bottom' }))
  rerender(
    <Chat
      view={{ ...next, items: [...next.items, { type: 'notice', id: 'end', text: 'Done' }] }}
      mode="normal"
      api={api}
    />
  )
  expect(end.scrollIntoView).toHaveBeenCalled()
})
