import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import { applyHostEvent, applyUpdate, emptyView } from '../../src/shared/transcript'
import type { SessionView } from '../../src/shared/types'
import { Chat } from '../../src/renderer/src/components/Chat'
import { fakeApi } from './helpers'

function viewWith(text: string): SessionView {
  let v = applyHostEvent(emptyView('s1'), { kind: 'turn_start', text: 'fix it' })
  v = applyUpdate(v, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } })
  return { ...v, running: false }
}

/** Gives the chat a fake scroll geometry: 1000px of content in a 400px window. */
function scrollTo(chat: HTMLElement, top: number): void {
  Object.defineProperty(chat, 'scrollHeight', { value: 1000, configurable: true })
  Object.defineProperty(chat, 'clientHeight', { value: 400, configurable: true })
  act(() => {
    chat.scrollTop = top
    fireEvent.scroll(chat)
  })
}

const button = (): HTMLElement | null => screen.queryByRole('button', { name: /^Back to bottom/ })

test('the button shows when the view is well above the end and hides near it', () => {
  render(<Chat view={viewWith('one')} api={fakeApi()} />)
  const chat = document.querySelector('.chat') as HTMLElement
  expect(button()).toBeNull()
  scrollTo(chat, 500) // 100px from the end: still "at the bottom"
  expect(button()).toBeNull()
  scrollTo(chat, 100) // 500px from the end
  expect(button()).toBeInTheDocument()
  scrollTo(chat, 590)
  expect(button()).toBeNull()
})

test('new output below while reading marks the button; clicking scrolls down smoothly and follows again', async () => {
  const scrollIntoView = vi.fn()
  const original = Element.prototype.scrollIntoView
  Element.prototype.scrollIntoView = scrollIntoView
  try {
    const api = fakeApi()
    const { rerender } = render(<Chat view={viewWith('one')} api={api} />)
    const chat = document.querySelector('.chat') as HTMLElement
    const smooth = vi.fn()
    chat.scrollTo = smooth as unknown as typeof chat.scrollTo
    scrollTo(chat, 100)
    expect(button()).toHaveAccessibleName('Back to bottom')
    rerender(<Chat view={viewWith('one two')} api={api} />)
    expect(button()).toHaveAccessibleName('Back to bottom, new output below')

    await userEvent.click(button()!)
    expect(smooth).toHaveBeenCalledWith({ top: 1000, behavior: 'smooth' })
    // following resumes: the next output scrolls to the end again
    scrollIntoView.mockClear()
    rerender(<Chat view={viewWith('one two three')} api={api} />)
    expect(scrollIntoView).toHaveBeenCalled()
  } finally {
    Element.prototype.scrollIntoView = original
  }
})

test('a tall active question opens at the top and the jump button stays off its options', () => {
  const original = Element.prototype.scrollIntoView
  const scroll = vi.fn()
  Element.prototype.scrollIntoView = scroll
  try {
    const view = applyHostEvent(viewWith('Let me check'), {
      kind: 'ask',
      askId: 'a',
      questions: [{ question: 'Choose', options: [{ label: 'A' }, { label: 'B' }] }]
    })
    render(<Chat view={view} api={fakeApi()} />)
    const chat = screen.getByRole('log')
    const card = screen.getByTestId('ask-card')
    expect(scroll).toHaveBeenLastCalledWith({ block: 'start' })
    expect(scroll.mock.contexts.at(-1)).toBe(card)
    Object.defineProperty(card, 'clientHeight', { value: 500 })
    scrollTo(chat, 300)
    expect(button()).toBeNull()
    scrollTo(chat, 0)
    expect(button()).toBeVisible()
  } finally {
    Element.prototype.scrollIntoView = original
  }
})
