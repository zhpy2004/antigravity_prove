import { act, renderHook, waitFor } from '@testing-library/react'
import {
  DRAFT_CHANGE_EVENT,
  hasDraft,
  writeDraft,
  writeDraftAttachments
} from '../../src/renderer/src/drafts'
import { useSessions } from '../../src/renderer/src/store'
import type { HostBroadcast } from '../../src/shared/ipc-contract'
import type { ManagerEvent, PermissionView } from '../../src/shared/types'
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

test('cold-open with local snapshot paints immediately in connecting state and attaches via resumeSession', async () => {
  const api = fakeApi()
  let finishResume: (init: { sessionId: string; configOptions: [] }) => void = () => {}
  api.sessionSnapshot.mockResolvedValue({
    sessionId: 's-hist',
    items: [
      { type: 'user', id: 'snap-u', text: 'Earlier question' },
      { type: 'agent', id: 'snap-a', text: 'Earlier answer' }
    ],
    truncated: false
  })
  api.resumeSession.mockImplementation(
    () =>
      new Promise((resolve) => {
        finishResume = resolve
      })
  )

  const { result } = renderHook(() => useSessions(api, true))
  await act(async () => {
    result.current.selectSession({ sessionId: 's-hist', cwd: 'C:\\repo', title: 'Hist' })
    await Promise.resolve()
  })

  expect(result.current.activeId).toBe('s-hist')
  expect(result.current.views['s-hist'].items).toHaveLength(2)
  expect(result.current.views['s-hist'].connecting).toBe(true)
  expect(result.current.views['s-hist'].loading).toBe(false)
  expect(api.resumeSession).toHaveBeenCalledWith('s-hist', 'C:\\repo')
  expect(api.loadSession).not.toHaveBeenCalled()

  // Switching away before resume resolves keeps focus on the newer session.
  act(() => result.current.openSession({ sessionId: 's-other', configOptions: [] }, 'C:\\other'))
  expect(result.current.activeId).toBe('s-other')

  await act(async () => {
    finishResume({ sessionId: 's-hist', configOptions: [] })
    await Promise.resolve()
  })
  expect(result.current.activeId).toBe('s-other')
  expect(result.current.views['s-hist'].connecting).toBe(false)
  expect(result.current.views['s-hist'].items).toHaveLength(2)
})

test('cold-open falls back to loadSession when snapshot is missing or resumeSession rejects', async () => {
  const api = fakeApi()
  // Case 1: missing snapshot -> never calls resumeSession
  api.sessionSnapshot.mockResolvedValueOnce(null)
  const { result } = renderHook(() => useSessions(api, true))
  await act(async () => {
    result.current.selectSession({ sessionId: 's-nosnap', cwd: 'C:\\repo', title: 'NoSnap' })
    await Promise.resolve()
  })
  expect(api.resumeSession).not.toHaveBeenCalled()
  expect(api.loadSession).toHaveBeenCalledWith('s-nosnap', 'C:\\repo')

  // Case 2: snapshot present, resumeSession rejects -> clears snapshot, sets loading, calls loadSession
  api.sessionSnapshot.mockResolvedValueOnce({
    sessionId: 's-reject',
    items: [{ type: 'agent', id: 'snap-a', text: 'Stale snapshot' }],
    truncated: false
  })
  api.resumeSession.mockRejectedValueOnce(new Error('session not found'))
  let finishLoad: (init: { sessionId: string; configOptions: [] }) => void = () => {}
  api.loadSession.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishLoad = resolve
      })
  )
  await act(async () => {
    result.current.selectSession({ sessionId: 's-reject', cwd: 'C:\\repo', title: 'Reject' })
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
  })
  expect(api.resumeSession).toHaveBeenCalledWith('s-reject', 'C:\\repo')
  expect(api.loadSession).toHaveBeenCalledWith('s-reject', 'C:\\repo')
  expect(result.current.views['s-reject'].items).toEqual([])
  expect(result.current.views['s-reject'].connecting).toBe(false)
  expect(result.current.views['s-reject'].loading).toBe(true)

  await act(async () => {
    finishLoad({ sessionId: 's-reject', configOptions: [] })
    await Promise.resolve()
  })
  expect(result.current.views['s-reject'].loading).toBe(false)
})

test('resume-mode reload events preserve visible transcript while applying', () => {
  const api = fakeApi()
  let push: (e: ManagerEvent) => void = () => {}
  api.onEvent.mockImplementation((cb: (e: ManagerEvent) => void) => {
    push = cb
    return () => {}
  })
  const { result } = renderHook(() => useSessions(api, true))
  act(() => result.current.openSession({ sessionId: 's1', configOptions: [] }, 'C:\\w'))
  act(() => {
    push({ sessionId: 's1', type: 'host', event: { kind: 'turn_start', text: 'hello' } })
    push({
      sessionId: 's1',
      type: 'host',
      event: { kind: 'reload', phase: 'start', mode: 'resume' }
    })
  })
  expect(result.current.views.s1.items).toHaveLength(1)
  expect(result.current.views.s1.applying).toBe(true)
  expect(result.current.views.s1.loading).toBe(false)
  act(() => {
    push({
      sessionId: 's1',
      type: 'host',
      event: { kind: 'reload', phase: 'done', configOptions: [] }
    })
  })
  expect(result.current.views.s1.items).toHaveLength(1)
  expect(result.current.views.s1.applying).toBe(false)
})

test('post-turn wakeup on a background session maps to unread-done and wakeup permission maps to needs-attention', () => {
  const api = fakeApi()
  let push: (e: ManagerEvent) => void = () => {}
  api.onEvent.mockImplementation((cb: (e: ManagerEvent) => void) => {
    push = cb
    return () => {}
  })
  const perm: PermissionView = {
    sessionId: 's1',
    toolCall: { toolCallId: 'wp1', name: 'bash' },
    options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }]
  }
  const { result } = renderHook(() => useSessions(api))
  act(() => {
    result.current.openSession({ sessionId: 's1', configOptions: [] }, 'C:\\w')
    result.current.openSession({ sessionId: 's2', configOptions: [] }, 'C:\\w')
  })
  expect(result.current.activeId).toBe('s2')

  // Idle wakeup message on inactive session -> unread-done
  act(() => {
    push({ sessionId: 's1', type: 'host', event: { kind: 'wakeup' } })
  })
  expect(result.current.sessionStatuses.s1).toBe('unread-done')
  expect(result.current.views.s1.running).toBe(false)

  // Idle wakeup permission on inactive session -> needs-attention (takes priority over unread-done)
  act(() => {
    push({
      sessionId: 's1',
      type: 'host',
      event: { kind: 'permission', requestKey: 'wp1', params: perm, wakeup: true }
    })
  })
  expect(result.current.sessionStatuses.s1).toBe('needs-attention')

  // Resolving permission drops back to unread-done until opened
  act(() => {
    push({
      sessionId: 's1',
      type: 'host',
      event: { kind: 'permission_resolved', requestKey: 'wp1', resolution: 'allowed' }
    })
  })
  expect(result.current.sessionStatuses.s1).toBe('unread-done')

  // Opening the session clears unread-done
  act(() => {
    result.current.setActive('s1')
  })
  expect(result.current.sessionStatuses.s1).toBeUndefined()
})

test('sessionStatuses tracks running, needs-attention, unread-done, exited and clears unread on open', () => {
  const api = fakeApi()
  let push: (e: ManagerEvent) => void = () => {}
  api.onEvent.mockImplementation((cb: (e: ManagerEvent) => void) => {
    push = cb
    return () => {}
  })
  const perm: PermissionView = {
    sessionId: 's2',
    toolCall: { toolCallId: 't1', name: 'bash' },
    options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }]
  }
  const { result } = renderHook(() => useSessions(api))
  act(() => result.current.openSession({ sessionId: 's1', configOptions: [] }, 'C:\\a'))
  act(() => result.current.openSession({ sessionId: 's2', configOptions: [] }, 'C:\\b'))
  act(() => result.current.setActive('s1'))

  // Background turn starts -> running
  act(() => push({ sessionId: 's2', type: 'host', event: { kind: 'turn_start', text: 'go' } }))
  expect(result.current.sessionStatuses.s2).toBe('running')

  // Permission while running -> needs-attention takes priority
  act(() =>
    push({
      sessionId: 's2',
      type: 'host',
      event: { kind: 'permission', requestKey: 'p1', params: perm }
    })
  )
  expect(result.current.sessionStatuses.s2).toBe('needs-attention')

  // Resolving permission drops back to running
  act(() =>
    push({
      sessionId: 's2',
      type: 'host',
      event: { kind: 'permission_resolved', requestKey: 'p1', resolution: 'allowed' }
    })
  )
  expect(result.current.sessionStatuses.s2).toBe('running')

  // Unanswered ask -> needs-attention; deferring clears back to running
  act(() =>
    push({
      sessionId: 's2',
      type: 'host',
      event: { kind: 'ask', askId: 'a1', questions: [{ question: 'q', options: [] }] }
    })
  )
  expect(result.current.sessionStatuses.s2).toBe('needs-attention')
  act(() => push({ sessionId: 's2', type: 'host', event: { kind: 'ask_deferred', askId: 'a1' } }))
  expect(result.current.sessionStatuses.s2).toBe('running')

  // Non-active normal completion -> unread-done, cleared on setActive
  act(() =>
    push({
      sessionId: 's2',
      type: 'host',
      event: { kind: 'turn_end', result: { stopReason: 'end_turn' } }
    })
  )
  expect(result.current.sessionStatuses.s2).toBe('unread-done')
  act(() => result.current.setActive('s2'))
  expect(result.current.sessionStatuses.s2).toBeUndefined()

  // Active normal completion -> no unread-done; cancelled completion -> no unread-done
  act(() => push({ sessionId: 's2', type: 'host', event: { kind: 'turn_start', text: 'x' } }))
  act(() =>
    push({
      sessionId: 's2',
      type: 'host',
      event: { kind: 'turn_end', result: { stopReason: 'end_turn' } }
    })
  )
  expect(result.current.sessionStatuses.s2).toBeUndefined()

  act(() => result.current.setActive('s1'))
  act(() => push({ sessionId: 's2', type: 'host', event: { kind: 'turn_start', text: 'y' } }))
  act(() =>
    push({
      sessionId: 's2',
      type: 'host',
      event: { kind: 'turn_end', result: { stopReason: 'cancelled' } }
    })
  )
  expect(result.current.sessionStatuses.s2).toBeUndefined()

  // turn_error -> exited; new turn clears error state
  act(() =>
    push({
      sessionId: 's2',
      type: 'host',
      event: { kind: 'turn_error', message: 'boom' }
    })
  )
  expect(result.current.sessionStatuses.s2).toBe('exited')
  act(() => push({ sessionId: 's2', type: 'host', event: { kind: 'turn_start', text: 'retry' } }))
  expect(result.current.sessionStatuses.s2).toBe('running')

  // agent_exit -> exited
  act(() => push({ sessionId: 's2', type: 'host', event: { kind: 'agent_exit', code: 1 } }))
  expect(result.current.sessionStatuses.s2).toBe('exited')
})

test('loadedIds tracks main-process loaded sessions and closeSession releases local state on success only', async () => {
  const api = fakeApi()
  api.loadedIds.mockResolvedValue(['s1'])
  let hostPush: (e: HostBroadcast) => void = () => {}
  api.onHost.mockImplementation((cb: (e: HostBroadcast) => void) => {
    hostPush = cb
    return () => {}
  })
  const { result } = renderHook(() => useSessions(api))
  await waitFor(() => expect(result.current.loadedIds).toEqual(['s1']))

  act(() => result.current.openSession({ sessionId: 's1', configOptions: [] }, 'C:\\a'))
  act(() => hostPush({ type: 'loaded', ids: ['s1', 's2'] }))
  expect(result.current.loadedIds).toEqual(['s1', 's2'])

  // Failure leaves local state intact.
  api.closeSession.mockRejectedValueOnce(new Error('SESSION_RUNNING'))
  await expect(result.current.closeSession('s1')).rejects.toThrow('SESSION_RUNNING')
  expect(result.current.open).toEqual(['s1'])
  expect(result.current.activeId).toBe('s1')

  // Success removes from open/views/loadedIds and clears activeId.
  api.closeSession.mockResolvedValueOnce(undefined)
  await act(async () => {
    await result.current.closeSession('s1')
  })
  expect(api.closeSession).toHaveBeenLastCalledWith('s1')
  expect(result.current.open).toEqual([])
  expect(result.current.views.s1).toBeUndefined()
  expect(result.current.activeId).toBeNull()
  expect(result.current.loadedIds).toEqual(['s2'])
})

test('hasDraft detects text or attachment drafts and notifies only on empty/non-empty transitions', () => {
  const events: string[] = []
  const onChange = (e: Event) =>
    events.push((e as CustomEvent<{ sessionId: string }>).detail.sessionId)
  window.addEventListener(DRAFT_CHANGE_EVENT, onChange)
  try {
    expect(hasDraft('s1')).toBe(false)
    writeDraft('s1', '   ')
    expect(hasDraft('s1')).toBe(false)
    expect(events).toEqual([])
    writeDraft('s1', 'hello')
    expect(hasDraft('s1')).toBe(true)
    expect(events).toEqual(['s1'])
    writeDraft('s1', 'hello world')
    expect(events).toEqual(['s1'])
    writeDraft('s1', '')
    expect(hasDraft('s1')).toBe(false)
    expect(events).toEqual(['s1', 's1'])
    writeDraftAttachments('s1', [{ kind: 'file', path: 'C:\\a.txt', name: 'a.txt' }])
    expect(hasDraft('s1')).toBe(true)
    expect(events).toEqual(['s1', 's1', 's1'])
    writeDraftAttachments('s1', [])
    expect(hasDraft('s1')).toBe(false)
    expect(events).toEqual(['s1', 's1', 's1', 's1'])
  } finally {
    window.removeEventListener(DRAFT_CHANGE_EVENT, onChange)
  }
})

test('closeSession during in-flight selectSession snapshot prevents reopening the session', async () => {
  const api = fakeApi()
  let resolveSnap!: (v: {
    sessionId: string
    items: { type: 'user'; id: string; text: string }[]
    truncated: boolean
  }) => void
  api.sessionSnapshot.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveSnap = resolve
      })
  )
  api.closeSession.mockResolvedValueOnce(undefined)
  const { result } = renderHook(() => useSessions(api, true))

  act(() => {
    result.current.selectSession({ sessionId: 's-race', cwd: 'C:\\repo', title: 'Race' })
  })
  await act(async () => {
    await result.current.closeSession('s-race')
  })
  await act(async () => {
    resolveSnap({
      sessionId: 's-race',
      items: [{ type: 'user', id: 'u1', text: 'ghost' }],
      truncated: false
    })
    await Promise.resolve()
    await Promise.resolve()
  })
  expect(api.resumeSession).not.toHaveBeenCalled()
  expect(api.loadSession).not.toHaveBeenCalled()
  expect(result.current.open).not.toContain('s-race')
})
