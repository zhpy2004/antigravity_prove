import { describe, expect, test, vi } from 'vitest'
import { TaskbarAttention, type AttentionWindow } from '../../src/main/attention'
import type { ManagerEvent, PermissionView } from '../../src/shared/types'

function makeWindow(focused = false): AttentionWindow & {
  focused: boolean
  destroyed: boolean
  flashFrame: ReturnType<typeof vi.fn>
  setProgressBar: ReturnType<typeof vi.fn>
} {
  const win = {
    focused,
    destroyed: false,
    isFocused: () => win.focused,
    isDestroyed: () => win.destroyed,
    flashFrame: vi.fn(),
    setProgressBar: vi.fn()
  }
  return win
}

const PERM_PARAMS: PermissionView = {
  sessionId: 's1',
  toolCall: { toolCallId: 'tc1', name: 'bash', args: { CommandLine: 'npm test' } },
  options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }]
}

const permEvent = (sessionId: string, requestKey: string, autoApproved?: true): ManagerEvent => ({
  sessionId,
  type: 'host',
  event: {
    kind: 'permission',
    requestKey,
    params: { ...PERM_PARAMS, sessionId },
    ...(autoApproved ? { autoApproved } : {})
  }
})

const permResolved = (sessionId: string, requestKey: string): ManagerEvent => ({
  sessionId,
  type: 'host',
  event: { kind: 'permission_resolved', requestKey, resolution: 'allowed' }
})

const askEvent = (sessionId: string, askId: string): ManagerEvent => ({
  sessionId,
  type: 'host',
  event: { kind: 'ask', askId, questions: [{ question: 'Proceed?', options: [] }] }
})

describe('TaskbarAttention', () => {
  test('flashes frame and sets paused progress bar on unfocused permission or ask, ignoring auto-approved', () => {
    const win = makeWindow(false)
    const attention = new TaskbarAttention(() => win)

    attention.onEvent(permEvent('s1', 'p-auto', true))
    expect(win.flashFrame).not.toHaveBeenCalled()
    expect(win.setProgressBar).not.toHaveBeenCalled()

    attention.onEvent(permEvent('s1', 'p1'))
    expect(win.flashFrame).toHaveBeenCalledWith(true)
    expect(win.setProgressBar).toHaveBeenCalledWith(1, { mode: 'paused' })

    win.flashFrame.mockClear()
    win.setProgressBar.mockClear()
    attention.onEvent(permResolved('s1', 'p1'))
    expect(win.flashFrame).toHaveBeenCalledWith(false)
    expect(win.setProgressBar).toHaveBeenCalledWith(-1)

    win.flashFrame.mockClear()
    win.setProgressBar.mockClear()
    attention.onEvent(askEvent('s2', 'a1'))
    expect(win.flashFrame).toHaveBeenCalledWith(true)
    expect(win.setProgressBar).toHaveBeenCalledWith(1, { mode: 'paused' })

    // Deferring an ask drops the attention cue.
    win.flashFrame.mockClear()
    win.setProgressBar.mockClear()
    attention.onEvent({
      sessionId: 's2',
      type: 'host',
      event: { kind: 'ask_deferred', askId: 'a1' }
    })
    expect(win.flashFrame).toHaveBeenCalledWith(false)
    expect(win.setProgressBar).toHaveBeenCalledWith(-1)
  })

  test('does not flash while focused, clears on focus, and restores progress cue on blur', () => {
    const win = makeWindow(true)
    const attention = new TaskbarAttention(() => win)

    attention.onEvent(permEvent('s1', 'p1'))
    expect(win.flashFrame).not.toHaveBeenCalled()
    expect(win.setProgressBar).not.toHaveBeenCalled()

    win.focused = false
    attention.onBlur()
    expect(win.setProgressBar).toHaveBeenCalledWith(1, { mode: 'paused' })

    win.flashFrame.mockClear()
    win.setProgressBar.mockClear()
    win.focused = true
    attention.onFocus()
    expect(win.flashFrame).not.toHaveBeenCalled()
    expect(win.setProgressBar).toHaveBeenCalledWith(-1)

    // Focusing after an unfocused alert clears both flashFrame and progress bar.
    win.focused = false
    attention.onEvent(askEvent('s1', 'a1'))
    expect(win.flashFrame).toHaveBeenCalledWith(true)
    win.flashFrame.mockClear()
    win.setProgressBar.mockClear()
    win.focused = true
    attention.onFocus()
    expect(win.flashFrame).toHaveBeenCalledWith(false)
    expect(win.setProgressBar).toHaveBeenCalledWith(-1)
  })

  test('keeps cues active while another pending item remains and clears symmetrically across teardown', () => {
    const win = makeWindow(false)
    const attention = new TaskbarAttention(() => win)

    attention.onEvent(permEvent('s1', 'p1'))
    attention.onEvent(askEvent('s2', 'a1'))
    win.flashFrame.mockClear()
    win.setProgressBar.mockClear()

    // Clearing s1 leaves s2 pending.
    attention.forgetSession('s1')
    expect(win.flashFrame).not.toHaveBeenCalledWith(false)
    expect(win.setProgressBar).not.toHaveBeenCalledWith(-1)

    // Resolving s2 clears both cues.
    attention.onEvent({
      sessionId: 's2',
      type: 'host',
      event: { kind: 'ask_resolved', askId: 'a1', answers: { 'Proceed?': 'yes' } }
    })
    expect(win.flashFrame).toHaveBeenCalledWith(false)
    expect(win.setProgressBar).toHaveBeenCalledWith(-1)

    // agent_exit clears the session's cues.
    attention.onEvent(permEvent('s3', 'p3'))
    win.flashFrame.mockClear()
    win.setProgressBar.mockClear()
    attention.onEvent({ sessionId: 's3', type: 'host', event: { kind: 'agent_exit', code: 1 } })
    expect(win.flashFrame).toHaveBeenCalledWith(false)
    expect(win.setProgressBar).toHaveBeenCalledWith(-1)

    // resetAgent clears pending cues and survives destroyed/null windows.
    attention.onEvent(permEvent('s4', 'p4'))
    win.flashFrame.mockClear()
    win.setProgressBar.mockClear()
    attention.resetAgent()
    expect(win.flashFrame).toHaveBeenCalledWith(false)
    expect(win.setProgressBar).toHaveBeenCalledWith(-1)

    attention.onEvent(permEvent('s5', 'p5'))
    win.flashFrame.mockClear()
    win.setProgressBar.mockClear()
    attention.dispose()
    expect(win.flashFrame).toHaveBeenCalledWith(false)
    expect(win.setProgressBar).toHaveBeenCalledWith(-1)

    win.destroyed = true
    expect(() => {
      attention.onEvent(permEvent('s6', 'p6'))
      attention.onFocus()
      attention.dispose()
    }).not.toThrow()

    const headless = new TaskbarAttention(() => null)
    expect(() => {
      headless.onEvent(permEvent('s1', 'p1'))
      headless.onFocus()
      headless.resetAgent()
      headless.dispose()
    }).not.toThrow()
  })

  test('flashes and clears symmetrically for idle post-turn wakeup permissions', () => {
    const win = makeWindow(false)
    const attention = new TaskbarAttention(() => win)

    attention.onEvent({
      sessionId: 's-wake',
      type: 'host',
      event: {
        kind: 'permission',
        requestKey: 'wp1',
        params: { ...PERM_PARAMS, sessionId: 's-wake' },
        wakeup: true
      }
    })
    expect(win.flashFrame).toHaveBeenCalledWith(true)
    expect(win.setProgressBar).toHaveBeenCalledWith(1, { mode: 'paused' })

    win.flashFrame.mockClear()
    win.setProgressBar.mockClear()
    attention.onEvent(permResolved('s-wake', 'wp1'))
    expect(win.flashFrame).toHaveBeenCalledWith(false)
    expect(win.setProgressBar).toHaveBeenCalledWith(-1)
  })

  test('clearWindowCues clears taskbar cues on window close without permanently disposing attention', () => {
    const win = makeWindow(false)
    const attention = new TaskbarAttention(() => win)

    attention.onEvent(permEvent('s1', 'p1'))
    expect(win.flashFrame).toHaveBeenCalledWith(true)
    win.flashFrame.mockClear()
    win.setProgressBar.mockClear()

    attention.clearWindowCues()
    expect(win.flashFrame).toHaveBeenCalledWith(false)
    expect(win.setProgressBar).toHaveBeenCalledWith(-1)

    // Subsequent recreated window still receives attention cues.
    win.flashFrame.mockClear()
    win.setProgressBar.mockClear()
    attention.onEvent(askEvent('s1', 'a2'))
    expect(win.flashFrame).toHaveBeenCalledWith(true)
    expect(win.setProgressBar).toHaveBeenCalledWith(1, { mode: 'paused' })
  })
})
