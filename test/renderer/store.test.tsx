import { act, renderHook } from '@testing-library/react'
import { nextViewMode, useSessions } from '../../src/renderer/src/store'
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

test('view mode cycles normal → thinking → verbose → normal', () => {
  expect(nextViewMode('normal')).toBe('thinking')
  expect(nextViewMode('thinking')).toBe('verbose')
  expect(nextViewMode('verbose')).toBe('normal')
})
