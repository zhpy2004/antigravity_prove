import { describe, expect, test } from 'vitest'
import { applyHostEvent, applyUpdate, emptyView } from '../../src/shared/transcript'
import {
  coalesceManagerEvents,
  isImmediateManagerEvent,
  type StampedManagerEvent
} from '../../src/shared/event-batch'
import type { ManagerEvent, SessionView } from '../../src/shared/types'

function reduceAll(events: StampedManagerEvent[]): Record<string, SessionView> {
  const views: Record<string, SessionView> = {}
  for (const { e, now } of events) {
    if (e.type === 'queue') continue
    const prev = views[e.sessionId] ?? emptyView(e.sessionId)
    views[e.sessionId] =
      e.type === 'update' ? applyUpdate(prev, e.update, now) : applyHostEvent(prev, e.event)
  }
  return views
}

const textChunk = (
  sessionId: string,
  kind: 'agent_message_chunk' | 'agent_thought_chunk' | 'user_message_chunk',
  text: string,
  now = 100
): StampedManagerEvent => ({
  e: {
    sessionId,
    type: 'update',
    update: { sessionUpdate: kind, content: { type: 'text', text } }
  },
  now
})

describe('event-batch', () => {
  test('coalesces adjacent text and thought deltas per session, even when sessions interleave', () => {
    const batch: StampedManagerEvent[] = [
      textChunk('s1', 'agent_thought_chunk', 'plan '),
      textChunk('s2', 'agent_message_chunk', 'bg-1 '),
      textChunk('s1', 'agent_thought_chunk', 'first'),
      textChunk('s1', 'agent_message_chunk', 'Hel'),
      textChunk('s2', 'agent_message_chunk', 'bg-2'),
      textChunk('s1', 'agent_message_chunk', 'lo!'),
      textChunk('s1', 'user_message_chunk', 'a'),
      textChunk('s1', 'user_message_chunk', 'b')
    ]
    const out = coalesceManagerEvents(batch)
    expect(out).toHaveLength(4)
    expect(reduceAll(out)).toEqual(reduceAll(batch))
  })

  test('preserves exact order across interleaved tool and host events', () => {
    const batch: StampedManagerEvent[] = [
      textChunk('s1', 'agent_message_chunk', 'before '),
      {
        e: {
          sessionId: 's1',
          type: 'update',
          update: {
            sessionUpdate: 'tool_call',
            toolCallId: 't1',
            name: 'edit_file',
            kind: 'edit',
            status: 'in_progress',
            title: 'Editing',
            locations: [{ path: 'a.ts' }],
            content: [{ type: 'diff', path: 'a.ts', oldText: '1', newText: '2' }]
          }
        },
        now: 10
      },
      {
        e: {
          sessionId: 's1',
          type: 'update',
          update: {
            sessionUpdate: 'tool_call_update',
            toolCallId: 't1',
            status: 'completed',
            locations: [{ path: 'b.ts' }],
            content: [{ type: 'text', text: 'done' }],
            rawOutput: { output: 'ok', exit_code: 0 }
          }
        },
        now: 50
      },
      textChunk('s1', 'agent_message_chunk', 'after')
    ]
    const out = coalesceManagerEvents(batch)
    expect(out).toHaveLength(3)
    expect(reduceAll(out)).toEqual(reduceAll(batch))
  })

  test('keeps latest queue event per session and is idempotent when run twice', () => {
    const q = (id: string): StampedManagerEvent => ({
      e: {
        sessionId: 's1',
        type: 'queue',
        items: [{ id, sessionId: 's1', text: id, createdAt: 1 }]
      }
    })
    const batch: StampedManagerEvent[] = [
      q('q1'),
      textChunk('s1', 'agent_message_chunk', 'a'),
      q('q2'),
      textChunk('s1', 'agent_message_chunk', 'b'),
      {
        e: {
          sessionId: 's1',
          type: 'update',
          update: { sessionUpdate: 'usage_update', used: 10, size: 100 }
        }
      },
      {
        e: {
          sessionId: 's1',
          type: 'update',
          update: { sessionUpdate: 'usage_update', used: 25, size: 100 }
        }
      }
    ]
    const once = coalesceManagerEvents(batch)
    expect(once.filter((x) => x.e.type === 'queue')).toEqual([q('q2')])
    expect(
      once.filter((x) => x.e.type === 'update' && x.e.update.sessionUpdate === 'usage_update')
    ).toHaveLength(1)
    expect(coalesceManagerEvents(once)).toEqual(once)
  })

  test('flags terminal and interactive host events for immediate flush', () => {
    const immediate: ManagerEvent[] = [
      { sessionId: 's1', type: 'host', event: { kind: 'turn_start', text: 'go' } },
      {
        sessionId: 's1',
        type: 'host',
        event: { kind: 'turn_end', result: { stopReason: 'end_turn' } }
      },
      { sessionId: 's1', type: 'host', event: { kind: 'turn_error', message: 'boom' } },
      { sessionId: 's1', type: 'host', event: { kind: 'agent_exit', code: 1 } },
      {
        sessionId: 's1',
        type: 'host',
        event: {
          kind: 'permission',
          requestKey: 'rk',
          params: { sessionId: 's1', toolCall: { toolCallId: 't1' }, options: [] }
        }
      },
      { sessionId: 's1', type: 'host', event: { kind: 'ask', askId: 'a1', questions: [] } },
      { sessionId: 's1', type: 'host', event: { kind: 'reload', phase: 'start' } },
      { sessionId: 's1', type: 'queue', items: [] }
    ]
    for (const e of immediate) expect(isImmediateManagerEvent(e)).toBe(true)

    const batchable: ManagerEvent[] = [
      {
        sessionId: 's1',
        type: 'update',
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'hi' } }
      },
      {
        sessionId: 's1',
        type: 'update',
        update: { sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'in_progress' }
      }
    ]
    for (const e of batchable) expect(isImmediateManagerEvent(e)).toBe(false)
  })

  test('coalesces interleaved updates for 16 concurrent tool calls without dropping any', () => {
    const events: StampedManagerEvent[] = []
    for (let i = 1; i <= 16; i++) {
      events.push({
        e: {
          sessionId: 's1',
          type: 'update',
          update: {
            sessionUpdate: 'tool_call',
            toolCallId: `t-${i}`,
            name: 'read_file',
            kind: 'read',
            status: 'in_progress',
            title: `Read file-${i}.ts`,
            locations: [{ path: `C:\\repo\\file-${i}.ts` }]
          }
        },
        now: 100 + i
      })
    }
    for (let i = 16; i >= 1; i--) {
      events.push({
        e: {
          sessionId: 's1',
          type: 'update',
          update: {
            sessionUpdate: 'tool_call_update',
            toolCallId: `t-${i}`,
            status: 'completed',
            rawOutput: { output: `content-${i}` }
          }
        },
        now: 200 + i
      })
    }
    const batched = coalesceManagerEvents(events)
    expect(batched).toHaveLength(16)
    const ids = batched.map((b) =>
      b.e.type === 'update' && 'toolCallId' in b.e.update ? b.e.update.toolCallId : ''
    )
    expect(ids).toEqual(Array.from({ length: 16 }, (_, idx) => `t-${idx + 1}`))
    for (const b of batched) {
      expect(b.e.type === 'update' && b.e.update.status).toBe('completed')
    }
  })

  test('new tool content text without rawOutput overrides prior rawOutput.output just like unbatched events', () => {
    const batch: StampedManagerEvent[] = [
      {
        e: {
          sessionId: 's1',
          type: 'update',
          update: {
            sessionUpdate: 'tool_call',
            toolCallId: 't1',
            name: 'run_command',
            kind: 'execute',
            status: 'in_progress',
            title: 'Run',
            rawOutput: { output: 'old', exit_code: 0 }
          }
        },
        now: 10
      },
      {
        e: {
          sessionId: 's1',
          type: 'update',
          update: {
            sessionUpdate: 'tool_call_update',
            toolCallId: 't1',
            status: 'completed',
            content: [{ type: 'text', text: 'new' }]
          }
        },
        now: 20
      }
    ]
    const out = coalesceManagerEvents(batch)
    expect(out).toHaveLength(1)
    expect(reduceAll(out)).toEqual(reduceAll(batch))
  })
})
