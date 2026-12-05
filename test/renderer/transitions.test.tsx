import { act, fireEvent, render } from '@testing-library/react'
import { vi } from 'vitest'
import { applyHostEvent, applyUpdate, emptyView } from '../../src/shared/transcript'
import type { SessionView } from '../../src/shared/types'
import { Chat } from '../../src/renderer/src/components/Chat'
import { fakeApi } from './helpers'

const REPLY = 'The parser now accepts empty files, and the tests pass.'

function viewWith(text: string, running: boolean): SessionView {
  let v = applyHostEvent(emptyView('s1'), { kind: 'turn_start', text: 'fix it' })
  v = applyUpdate(v, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } })
  return { ...v, running }
}
/** The reply text on screen, without its hover toolbar. */
function shownReply(): string {
  const msg = document.querySelector('.msg.agent')?.cloneNode(true) as HTMLElement | undefined
  msg?.querySelector('.msg-actions')?.remove()
  return msg?.textContent ?? ''
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: false })
})
afterEach(() => {
  vi.useRealTimers()
})

test('a streaming reply eases a new batch in instead of pasting it at once', () => {
  const api = fakeApi()
  const { rerender } = render(<Chat view={viewWith(REPLY, true)} mode="normal" api={api} />)
  expect(shownReply().length).toBeLessThan(REPLY.length)
  act(() => void vi.advanceTimersByTime(400))
  expect(shownReply()).toBe(REPLY)

  const more = `${REPLY} Next I will update the README.`
  rerender(<Chat view={viewWith(more, true)} mode="normal" api={api} />)
  expect(shownReply().length).toBeLessThan(more.length)
  expect(shownReply().startsWith(REPLY)).toBe(true)
  act(() => void vi.advanceTimersByTime(400))
  expect(shownReply()).toBe(more)
})

test('when the turn ends the whole reply shows at once', () => {
  const api = fakeApi()
  const { rerender } = render(<Chat view={viewWith(REPLY, true)} mode="normal" api={api} />)
  expect(shownReply().length).toBeLessThan(REPLY.length)
  rerender(<Chat view={viewWith(REPLY, false)} mode="normal" api={api} />)
  expect(shownReply()).toBe(REPLY)
})

test('a finished reply (a loaded session) shows in full straight away', () => {
  render(<Chat view={viewWith(REPLY, false)} mode="normal" api={fakeApi()} />)
  expect(shownReply()).toBe(REPLY)
})

/** Gives the chat a fake scroll geometry: 1000px of content in a 400px window. */
function geometry(chat: HTMLElement, top: number): void {
  Object.defineProperty(chat, 'scrollHeight', { value: 1000, configurable: true })
  Object.defineProperty(chat, 'clientHeight', { value: 400, configurable: true })
  chat.scrollTop = top
  fireEvent.scroll(chat)
}

test('new output follows only while the view is at the bottom', () => {
  const scroll = vi.fn()
  const original = Element.prototype.scrollIntoView
  Element.prototype.scrollIntoView = scroll
  try {
    const api = fakeApi()
    const { rerender } = render(<Chat view={viewWith('one', false)} mode="normal" api={api} />)
    const chat = document.querySelector('.chat') as HTMLElement
    // reading history further up: new text must not pull the view down
    geometry(chat, 100)
    scroll.mockClear()
    rerender(<Chat view={viewWith('one two', false)} mode="normal" api={api} />)
    expect(scroll).not.toHaveBeenCalled()
    // back at the bottom: following resumes
    geometry(chat, 600)
    rerender(<Chat view={viewWith('one two three', false)} mode="normal" api={api} />)
    expect(scroll).toHaveBeenCalled()
  } finally {
    Element.prototype.scrollIntoView = original
  }
})

test('sending a message jumps to the bottom even when reading history', () => {
  const scroll = vi.fn()
  const original = Element.prototype.scrollIntoView
  Element.prototype.scrollIntoView = scroll
  try {
    const api = fakeApi()
    const first = viewWith('one', false)
    const { rerender } = render(<Chat view={first} mode="normal" api={api} />)
    geometry(document.querySelector('.chat') as HTMLElement, 100)
    scroll.mockClear()
    const sent = applyHostEvent(first, { kind: 'turn_start', text: 'and the docs' })
    rerender(<Chat view={sent} mode="normal" api={api} />)
    expect(scroll).toHaveBeenCalled()
  } finally {
    Element.prototype.scrollIntoView = original
  }
})
