import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Chat } from '../../src/renderer/src/components/Chat'
import { Composer } from '../../src/renderer/src/components/Composer'
import { Sidebar } from '../../src/renderer/src/components/Sidebar'
import { useSessions } from '../../src/renderer/src/store'
import { applyHostEvent, applyUpdate } from '../../src/shared/transcript'
import type { ManagerEvent } from '../../src/shared/types'
import { fakeApi, turn1View } from './helpers'

test('C1: clicking an already-open session activates it without reloading', async () => {
  const api = fakeApi()
  api.listSessions.mockResolvedValue([{ sessionId: 's-old', title: 'Old one', cwd: 'C:\\w' }])
  const onOpen = vi.fn()
  const onActivate = vi.fn()
  render(
    <Sidebar
      api={api}
      activeId={null}
      openIds={['s-old']}
      onOpen={onOpen}
      onActivate={onActivate}
    />
  )
  await userEvent.click(await screen.findByRole('button', { name: 'Old one' }))
  expect(onActivate).toHaveBeenCalledWith('s-old')
  expect(api.loadSession).not.toHaveBeenCalled()
})

test('I2: restart reloads every open session into a fresh view', async () => {
  const api = fakeApi()
  let push: (e: ManagerEvent) => void = () => {}
  api.onEvent.mockImplementation((cb: (e: ManagerEvent) => void) => {
    push = cb
    return () => {}
  })
  const { result } = renderHook(() => useSessions(api))
  act(() => result.current.openSession({ sessionId: 's1', configOptions: [] }, 'C:\\w'))
  act(() =>
    push({
      sessionId: 's1',
      type: 'update',
      update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'old' } }
    })
  )
  act(() => push({ sessionId: 's1', type: 'host', event: { kind: 'agent_exit', code: 1 } }))
  expect(result.current.views.s1.exited).toBe(true)
  await act(async () => {
    await result.current.restart()
  })
  expect(api.restartAgent).toHaveBeenCalledTimes(1)
  expect(api.loadSession).toHaveBeenCalledWith('s1', 'C:\\w')
  expect(result.current.views.s1.exited).toBe(false)
  expect(result.current.views.s1.items).toEqual([]) // replay rebuilds it; no duplicate history
})

test('I3: a second restart while one is in flight does nothing', async () => {
  const api = fakeApi()
  let finish: () => void = () => {}
  api.restartAgent.mockImplementation(() => new Promise<void>((r) => (finish = r)))
  const { result } = renderHook(() => useSessions(api))
  let p1: Promise<void> = Promise.resolve()
  act(() => {
    p1 = result.current.restart()
    void result.current.restart()
  })
  expect(result.current.restarting).toBe(true)
  await act(async () => {
    finish()
    await p1
  })
  expect(api.restartAgent).toHaveBeenCalledTimes(1)
  expect(result.current.restarting).toBe(false)
})

test('I2/I3: Chat Restart uses onRestart and is disabled while restarting', async () => {
  const api = fakeApi()
  const onRestart = vi.fn()
  const view = applyHostEvent(turn1View(), { kind: 'agent_exit', code: 1 })
  const { rerender } = render(<Chat view={view} api={api} onRestart={onRestart} />)
  await userEvent.click(screen.getByRole('button', { name: 'Restart' }))
  expect(onRestart).toHaveBeenCalled()
  expect(api.restartAgent).not.toHaveBeenCalled()
  rerender(<Chat view={view} api={api} onRestart={onRestart} restarting />)
  expect(screen.getByRole('button', { name: /Restart/ })).toBeDisabled()
})

test('I4: double-Esc cancels a running turn even when focus is outside the composer', () => {
  const api = fakeApi()
  const running = applyHostEvent(turn1View(), { kind: 'turn_start', text: 'x' })
  render(<Composer view={running} sessionId="s1" api={api} queue={[]} />)
  fireEvent.keyDown(document.body, { key: 'Escape' })
  expect(api.cancel).not.toHaveBeenCalled()
  fireEvent.keyDown(document.body, { key: 'Escape' })
  expect(api.cancel).toHaveBeenCalledWith('s1')
})

test('I4: Esc outside the composer does nothing when idle', () => {
  const api = fakeApi()
  render(<Composer view={turn1View()} sessionId="s1" api={api} queue={[]} />)
  fireEvent.keyDown(document.body, { key: 'Escape' })
  expect(api.cancel).not.toHaveBeenCalled()
})

test('I5: a failed send puts the text back and shows the error', async () => {
  const api = fakeApi()
  api.send.mockRejectedValue(new Error('Unknown session: s1'))
  render(<Composer view={turn1View()} sessionId="s1" api={api} queue={[]} />)
  const input = screen.getByRole('textbox', { name: 'Message' })
  await userEvent.type(input, 'precious words{Enter}')
  await waitFor(() => expect(input).toHaveValue('precious words'))
  expect(screen.getByRole('alert')).toHaveTextContent('Unknown session: s1')
})

test('M10: the chat keeps following a growing agent message', () => {
  const scroll = vi.fn()
  Element.prototype.scrollIntoView = scroll
  const api = fakeApi()
  const v1 = applyUpdate(turn1View(), {
    sessionUpdate: 'agent_message_chunk',
    content: { type: 'text', text: ' more' }
  })
  const { rerender } = render(<Chat view={v1} api={api} />)
  const calls = scroll.mock.calls.length
  const v2 = applyUpdate(v1, {
    sessionUpdate: 'agent_message_chunk',
    content: { type: 'text', text: ' and more' }
  })
  rerender(<Chat view={v2} api={api} />)
  expect(scroll.mock.calls.length).toBeGreaterThan(calls)
})
