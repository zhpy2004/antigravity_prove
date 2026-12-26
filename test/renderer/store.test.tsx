import { act, renderHook } from '@testing-library/react'
import { useSessions } from '../../src/renderer/src/store'
import type { ManagerEvent } from '../../src/shared/types'
import { fakeApi } from './helpers'

test('events build views per session; queue events replace the queue; open sets active', () => {
  const api = fakeApi()
  let push: (e: ManagerEvent) => void = () => {}
  api.onEvent.mockImplementation((cb: (e: ManagerEvent) => void) => {
    push = cb
    return () => {}
  })
  const { result } = renderHook(() => useSessions(api))
  // replayed history arrives before session/load resolves
  act(() =>
    push({
      sessionId: 's1',
      type: 'update',
      update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'hi' } }
    })
  )
  act(() =>
    result.current.openSession({ sessionId: 's1', configOptions: [], tierName: 'T' }, 'C:\\w')
  )
  expect(result.current.activeId).toBe('s1')
  expect(result.current.views.s1.items).toHaveLength(1)
  expect(result.current.views.s1).toMatchObject({ cwd: 'C:\\w', tierName: 'T' })
  act(() => push({ sessionId: 's1', type: 'host', event: { kind: 'turn_start', text: 'go' } }))
  expect(result.current.views.s1.running).toBe(true)
  act(() =>
    push({
      sessionId: 's1',
      type: 'queue',
      items: [{ id: 'q', sessionId: 's1', text: 't', createdAt: 0 }]
    })
  )
  expect(result.current.queues.s1).toHaveLength(1)
  act(() => result.current.openSession({ sessionId: 's2', configOptions: [] }))
  expect(result.current.open).toEqual(['s1', 's2'])
  act(() => result.current.setActive('s1'))
  expect(result.current.activeId).toBe('s1')
})

test('streaming chunks coalesce per animation frame and flush immediately on terminal/interactive events', () => {
  const api = fakeApi()
  let push: (e: ManagerEvent) => void = () => {}
  api.onEvent.mockImplementation((cb: (e: ManagerEvent) => void) => {
    push = cb
    return () => {}
  })
  const frames = new Map<number, FrameRequestCallback>()
  let nextId = 1
  const origRaf = window.requestAnimationFrame
  const origCaf = window.cancelAnimationFrame
  const cancel = vi.fn((id: number) => {
    frames.delete(id)
  })
  const runNextFrame = (ts: number): void => {
    const first = frames.entries().next()
    if (first.done) throw new Error('no frame scheduled')
    const [id, cb] = first.value
    frames.delete(id)
    cb(ts)
  }
  window.requestAnimationFrame = vi.fn((cb: FrameRequestCallback) => {
    const id = nextId++
    frames.set(id, cb)
    return id
  })
  window.cancelAnimationFrame = cancel
  try {
    const { result, unmount } = renderHook(() => useSessions(api))
    act(() => result.current.openSession({ sessionId: 's1', configOptions: [] }, 'C:\\w'))
    act(() => result.current.openSession({ sessionId: 's2', configOptions: [] }, 'C:\\w2'))
    const initialStatuses = result.current.sessionStatuses

    act(() => {
      push({
        sessionId: 's1',
        type: 'update',
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Hel' } }
      })
      push({
        sessionId: 's1',
        type: 'update',
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'lo' } }
      })
    })
    // Buffered until the animation frame runs.
    expect(result.current.views.s1.items).toHaveLength(0)
    expect(frames.size).toBe(1)

    act(() => runNextFrame(16))
    expect(result.current.views.s1.items).toEqual([
      expect.objectContaining({ type: 'agent', text: 'Hello' })
    ])
    // Streaming text in s2 leaves s1 view and sessionStatuses referentially unchanged.
    const s1Before = result.current.views.s1
    act(() => {
      push({
        sessionId: 's2',
        type: 'update',
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'bg' } }
      })
      runNextFrame(32)
    })
    expect(result.current.views.s1).toBe(s1Before)
    expect(result.current.sessionStatuses).toBe(initialStatuses)

    // Terminal event flushes buffered chunks immediately in exact order.
    act(() => {
      push({
        sessionId: 's1',
        type: 'update',
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '!' } }
      })
      push({
        sessionId: 's1',
        type: 'host',
        event: { kind: 'turn_end', result: { stopReason: 'end_turn' } }
      })
    })
    expect(result.current.views.s1.items).toEqual([
      expect.objectContaining({ type: 'agent', text: 'Hello!' })
    ])
    expect(result.current.views.s1.running).toBe(false)
    expect(frames.size).toBe(0)

    // Unmount cancels any pending frame without throwing.
    act(() => {
      push({
        sessionId: 's1',
        type: 'update',
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '?' } }
      })
    })
    expect(frames.size).toBe(1)
    unmount()
    expect(cancel).toHaveBeenCalled()
    expect(frames.size).toBe(0)
  } finally {
    window.requestAnimationFrame = origRaf
    window.cancelAnimationFrame = origCaf
  }
})

test('post-turn wakeup on a background session sets attention status and clears on open', () => {
  const api = fakeApi()
  let push: (e: ManagerEvent) => void = () => {}
  api.onEvent.mockImplementation((cb: (e: ManagerEvent) => void) => {
    push = cb
    return () => {}
  })
  const { result } = renderHook(() => useSessions(api))
  act(() => {
    result.current.openSession({ sessionId: 's1', configOptions: [] }, 'C:\\w')
    result.current.openSession({ sessionId: 's2', configOptions: [] }, 'C:\\w')
  })
  expect(result.current.activeId).toBe('s2')
  act(() => {
    push({ sessionId: 's1', type: 'host', event: { kind: 'wakeup' } })
  })
  expect(result.current.sessionStatuses.s1).toBe('attention')
  expect(result.current.views.s1.running).toBe(false)
  act(() => {
    result.current.setActive('s1')
  })
  expect(result.current.sessionStatuses.s1).toBeUndefined()
})
