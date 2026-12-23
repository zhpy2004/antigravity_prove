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

test('upward wheel or touch immediately disengages stick even within 40px of the bottom', () => {
  const scrollIntoView = vi.fn()
  const original = Element.prototype.scrollIntoView
  Element.prototype.scrollIntoView = scrollIntoView
  try {
    const api = fakeApi()
    const { rerender } = render(<Chat view={viewWith('one')} api={api} />)
    const chat = document.querySelector('.chat') as HTMLElement
    Object.defineProperty(chat, 'scrollHeight', { value: 1000, configurable: true })
    Object.defineProperty(chat, 'clientHeight', { value: 400, configurable: true })
    act(() => {
      chat.scrollTop = 585 // 15px from bottom (< 40px)
      fireEvent.scroll(chat)
      fireEvent.wheel(chat, { deltaY: -12 })
    })
    scrollIntoView.mockClear()
    rerender(<Chat view={viewWith('one two')} api={api} />)
    expect(scrollIntoView).not.toHaveBeenCalled()

    // Re-stick at bottom, then disengage via downward finger drag (scrolling up).
    act(() => {
      chat.scrollTop = 600
      fireEvent.scroll(chat)
      fireEvent.touchStart(chat, { touches: [{ clientY: 200 }] })
      fireEvent.touchMove(chat, { touches: [{ clientY: 220 }] })
    })
    scrollIntoView.mockClear()
    rerender(<Chat view={viewWith('one two three')} api={api} />)
    expect(scrollIntoView).not.toHaveBeenCalled()
  } finally {
    Element.prototype.scrollIntoView = original
  }
})

test('back to bottom respects prefers-reduced-motion and cancels smooth jump on upward scroll', async () => {
  const origMatch = window.matchMedia
  try {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false
    }))
    render(<Chat view={viewWith('one')} api={fakeApi()} />)
    const chat = document.querySelector('.chat') as HTMLElement
    const scrollToMock = vi.fn()
    chat.scrollTo = scrollToMock as unknown as typeof chat.scrollTo
    scrollTo(chat, 100)
    await userEvent.click(button()!)
    expect(scrollToMock).toHaveBeenCalledWith({ top: 1000, behavior: 'instant' })

    // Now test cancelling a smooth jump via upward wheel.
    window.matchMedia = origMatch
    scrollToMock.mockClear()
    scrollTo(chat, 100)
    await userEvent.click(button()!)
    expect(scrollToMock).toHaveBeenLastCalledWith({ top: 1000, behavior: 'smooth' })
    act(() => {
      chat.scrollTop = 450
      fireEvent.wheel(chat, { deltaY: -20 })
    })
    expect(scrollToMock).toHaveBeenLastCalledWith({ top: 450, behavior: 'instant' })
  } finally {
    window.matchMedia = origMatch
  }
})

test('turn-completion auto-collapse compensates scrollTop so the final reply keeps its viewport Y', () => {
  const api = fakeApi()
  const live: SessionView = {
    ...applyHostEvent(emptyView('anchor-1'), { kind: 'turn_start', text: 'do work' }),
    running: true,
    items: [
      { type: 'user', id: 'u1', text: 'do work' },
      {
        type: 'tool',
        id: 't1',
        name: 'read',
        kind: 'read',
        status: 'completed',
        title: 'Read a.ts',
        paths: ['a.ts'],
        diffs: []
      },
      { type: 'agent', id: 'a1', text: 'Final answer' }
    ]
  }
  const { rerender } = render(<Chat view={live} api={api} />)
  const chat = document.querySelector('.chat') as HTMLElement
  Object.defineProperty(chat, 'scrollHeight', { value: 1600, configurable: true })
  Object.defineProperty(chat, 'clientHeight', { value: 400, configurable: true })
  act(() => {
    chat.scrollTop = 900
    fireEvent.scroll(chat)
  })
  const origRect = HTMLElement.prototype.getBoundingClientRect
  let reads = 0
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    if (this.matches('.msg.agent')) {
      const top = reads++ === 0 ? 300 : 120
      return {
        top,
        bottom: top + 40,
        left: 0,
        right: 500,
        width: 500,
        height: 40,
        x: 0,
        y: top,
        toJSON: () => ({})
      }
    }
    return origRect.call(this)
  }
  try {
    rerender(<Chat view={{ ...live, running: false }} api={api} />)
    expect(chat.scrollTop).toBe(720)
  } finally {
    HTMLElement.prototype.getBoundingClientRect = origRect
  }
})

test('expanding a <details> summary disengages stick-to-bottom immediately', () => {
  const scrollIntoView = vi.fn()
  const original = Element.prototype.scrollIntoView
  Element.prototype.scrollIntoView = scrollIntoView
  try {
    const view: SessionView = {
      ...applyHostEvent(emptyView('details-1'), { kind: 'turn_start', text: 'check' }),
      items: [
        { type: 'user', id: 'u1', text: 'check' },
        {
          type: 'permission',
          id: 'p1',
          params: {
            sessionId: 'details-1',
            canRemember: false,
            preview: { redacted: true, truncated: false, conflict: false },
            toolCall: {
              toolCallId: 't1',
              name: 'mcp_demo_go',
              title: 'Go',
              args: { url: 'https://example.invalid' }
            },
            options: []
          }
        }
      ]
    }
    const { rerender } = render(<Chat view={view} api={fakeApi()} />)
    const summary = document.querySelector('details summary') as HTMLElement
    expect(summary).not.toBeNull()
    fireEvent.click(summary)
    scrollIntoView.mockClear()
    rerender(
      <Chat
        view={{
          ...view,
          items: [...view.items, { type: 'agent', id: 'a1', text: 'More text' }]
        }}
        api={fakeApi()}
      />
    )
    expect(scrollIntoView).not.toHaveBeenCalled()
  } finally {
    Element.prototype.scrollIntoView = original
  }
})
