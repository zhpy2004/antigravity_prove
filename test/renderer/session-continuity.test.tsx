import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import { Chat } from '../../src/renderer/src/components/Chat'
import { Composer } from '../../src/renderer/src/components/Composer'
import { applyHostEvent, emptyView } from '../../src/shared/transcript'
import type { SessionView } from '../../src/shared/types'
import { fakeApi } from './helpers'

function finishedWorkView(sessionId: string): SessionView {
  let v = applyHostEvent(emptyView(sessionId, { cwd: 'C:\\w' }), {
    kind: 'turn_start',
    text: 'Check'
  })
  v = {
    ...v,
    items: [
      ...v.items,
      {
        type: 'tool',
        id: `${sessionId}-t1`,
        name: 'read',
        kind: 'read',
        status: 'completed',
        title: 'Read a.ts',
        paths: ['a.ts'],
        diffs: [],
        output: 'hello'
      },
      { type: 'agent', id: `${sessionId}-a1`, text: 'Done.' }
    ],
    running: false
  }
  return v
}

test('expanded Turn Trail and tool disclosures survive session switches without leaking across sessions', async () => {
  const user = userEvent.setup()
  const api = fakeApi()
  const v1 = finishedWorkView('sc-1')
  const v2 = finishedWorkView('sc-2')

  const { rerender } = render(<Chat view={v1} api={api} />)
  await user.click(screen.getByRole('button', { name: 'Work details' }))
  await user.click(screen.getByRole('button', { name: 'Read a.ts' }))
  expect(screen.getByRole('button', { name: 'Work details' })).toHaveAttribute(
    'aria-expanded',
    'true'
  )
  expect(screen.getByRole('button', { name: 'Read a.ts' })).toHaveAttribute('aria-expanded', 'true')

  // Switch to s2: s2 starts collapsed.
  rerender(<Chat view={v2} api={api} />)
  expect(screen.getByRole('button', { name: 'Work details' })).toHaveAttribute(
    'aria-expanded',
    'false'
  )

  // Switch back to s1: both disclosures are still expanded.
  rerender(<Chat view={v1} api={api} />)
  expect(screen.getByRole('button', { name: 'Work details' })).toHaveAttribute(
    'aria-expanded',
    'true'
  )
  expect(screen.getByRole('button', { name: 'Read a.ts' })).toHaveAttribute('aria-expanded', 'true')
})

test('scroll offset and stick-to-bottom flag survive session switches', () => {
  const scrollIntoView = vi.fn()
  const original = Element.prototype.scrollIntoView
  Element.prototype.scrollIntoView = scrollIntoView
  try {
    const api = fakeApi()
    const v1 = finishedWorkView('scroll-1')
    const v2 = finishedWorkView('scroll-2')
    const { rerender } = render(<Chat view={v1} api={api} />)
    const chat = document.querySelector('.chat') as HTMLElement
    Object.defineProperty(chat, 'scrollHeight', { value: 1200, configurable: true })
    Object.defineProperty(chat, 'clientHeight', { value: 400, configurable: true })
    act(() => {
      chat.scrollTop = 180
      fireEvent.scroll(chat)
    })

    // Switch to s2 (defaults to stick=true), then back to s1.
    rerender(<Chat view={v2} api={api} />)
    scrollIntoView.mockClear()
    rerender(<Chat view={v1} api={api} />)
    expect(chat.scrollTop).toBe(180)
    expect(scrollIntoView).not.toHaveBeenCalled()
  } finally {
    Element.prototype.scrollIntoView = original
  }
})

test('unsent text and attachment drafts survive session switches and clear on send', async () => {
  const user = userEvent.setup()
  const api = fakeApi()
  api.pickFiles.mockResolvedValue(['C:\\w\\notes.txt'])
  const v1 = emptyView('draft-1', { cwd: 'C:\\w' })
  const v2 = emptyView('draft-2', { cwd: 'C:\\w' })

  const { rerender } = render(
    <Composer key={v1.sessionId} view={v1} sessionId={v1.sessionId} api={api} queue={[]} />
  )
  await user.type(screen.getByRole('textbox', { name: 'Message' }), 'Half typed')
  await user.click(screen.getByRole('button', { name: 'Attach files' }))
  expect(await screen.findByText('notes.txt')).toBeInTheDocument()

  rerender(<Composer key={v2.sessionId} view={v2} sessionId={v2.sessionId} api={api} queue={[]} />)
  expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('')
  expect(screen.queryByText('notes.txt')).toBeNull()

  rerender(<Composer key={v1.sessionId} view={v1} sessionId={v1.sessionId} api={api} queue={[]} />)
  expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('Half typed')
  expect(screen.getByText('notes.txt')).toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'Send' }))
  rerender(<Composer key={v2.sessionId} view={v2} sessionId={v2.sessionId} api={api} queue={[]} />)
  rerender(<Composer key={v1.sessionId} view={v1} sessionId={v1.sessionId} api={api} queue={[]} />)
  expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('')
  expect(screen.queryByText('notes.txt')).toBeNull()
})
