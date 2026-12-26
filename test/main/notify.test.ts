import { shouldNotify } from '../../src/main/notify'
import { DEFAULT_SETTINGS } from '../../src/shared/app-settings'
import type { HostEvent, ManagerEvent, RequestPermissionParams } from '../../src/shared/types'

const host = (event: HostEvent): ManagerEvent => ({ sessionId: 's1', type: 'host', event })
const perm = (toolCall: Partial<RequestPermissionParams['toolCall']>): ManagerEvent =>
  host({
    kind: 'permission',
    requestKey: 'k',
    params: { sessionId: 's1', toolCall: { toolCallId: 't', ...toolCall }, options: [] }
  })
const bg = { focused: false, lang: 'en' as const, title: 'Parser refactor' }

test('nothing while the window has focus', () => {
  expect(
    shouldNotify(perm({ args: { CommandLine: 'echo hi' } }), DEFAULT_SETTINGS, {
      ...bg,
      focused: true
    })
  ).toBeNull()
})

test('approval: the command, else the file name, else the tool title', () => {
  expect(shouldNotify(perm({ args: { CommandLine: 'echo hi' } }), DEFAULT_SETTINGS, bg)).toEqual({
    title: 'Approval needed',
    body: 'echo hi'
  })
  expect(
    shouldNotify(perm({ locations: [{ path: 'C:/w/src/out.txt' }] }), DEFAULT_SETTINGS, bg)?.body
  ).toBe('out.txt')
  expect(shouldNotify(perm({ title: 'Fetch page' }), DEFAULT_SETTINGS, bg)?.body).toBe('Fetch page')
  expect(
    shouldNotify(perm({ args: { CommandLine: 'echo hi' } }), DEFAULT_SETTINGS, {
      ...bg,
      lang: 'zh'
    })?.title
  ).toBe('需要你的审批')
})

test('a question shows its first question', () => {
  const e = host({
    kind: 'ask',
    askId: 'a',
    questions: [{ question: 'Red or Blue?', options: [{ label: 'Red' }, { label: 'Blue' }] }]
  })
  expect(shouldNotify(e, DEFAULT_SETTINGS, bg)).toEqual({
    title: 'Antigravity is asking you',
    body: 'Red or Blue?'
  })
})

test('a finished turn shows the session title; an interrupted one stays quiet', () => {
  const done = host({ kind: 'turn_end', result: { stopReason: 'end_turn' } })
  expect(shouldNotify(done, DEFAULT_SETTINGS, bg)).toEqual({
    title: 'Turn finished',
    body: 'Parser refactor'
  })
  expect(shouldNotify(done, DEFAULT_SETTINGS, { ...bg, lang: 'zh' })?.title).toBe('回合完成')
  const cancelled = host({ kind: 'turn_end', result: { stopReason: 'cancelled' } })
  expect(shouldNotify(cancelled, DEFAULT_SETTINGS, bg)).toBeNull()
})

test('each kind can be switched off; other events never notify', () => {
  const off = {
    ...DEFAULT_SETTINGS,
    notifications: { permission: false, ask: false, turnEnd: false }
  }
  expect(shouldNotify(perm({ title: 'x' }), off, bg)).toBeNull()
  expect(
    shouldNotify(host({ kind: 'turn_end', result: { stopReason: 'end_turn' } }), off, bg)
  ).toBeNull()
  expect(shouldNotify(host({ kind: 'turn_start', text: 'x' }), DEFAULT_SETTINGS, bg)).toBeNull()
  expect(
    shouldNotify({ sessionId: 's1', type: 'queue', items: [] }, DEFAULT_SETTINGS, bg)
  ).toBeNull()
})

test('post-turn wakeup notifies when unfocused and turnEnd notifications are enabled', () => {
  const wake = host({ kind: 'wakeup' })
  expect(shouldNotify(wake, DEFAULT_SETTINGS, bg)).toEqual({
    title: 'Background task wakeup',
    body: 'Parser refactor'
  })
  expect(shouldNotify(wake, DEFAULT_SETTINGS, { ...bg, lang: 'zh' })).toEqual({
    title: '后台任务唤醒',
    body: 'Parser refactor'
  })
  expect(shouldNotify(wake, DEFAULT_SETTINGS, { ...bg, focused: true })).toBeNull()
  expect(
    shouldNotify(
      wake,
      { ...DEFAULT_SETTINGS, notifications: { permission: true, ask: true, turnEnd: false } },
      bg
    )
  ).toBeNull()
})
