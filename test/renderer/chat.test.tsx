import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Chat } from '../../src/renderer/src/components/Chat'
import { I18nProvider } from '../../src/renderer/src/I18nProvider'
import { PlanBox } from '../../src/renderer/src/components/PlanBox'
import { applyHostEvent, applyUpdate, emptyView } from '../../src/shared/transcript'
import { commitPrompt, createPrPrompt, type ActionTarget } from '../../src/shared/agent-actions'
import { withComments } from '../../src/shared/review-comments'
import type { ReviewComment } from '../../src/shared/git-types'
import type { SessionView } from '../../src/shared/types'
import { fakeApi, fx, turn1View } from './helpers'

const toolRows = () => screen.getAllByTestId('tool-row')

test('work is folded on replay, tool output and the change summary expand independently', async () => {
  const user = userEvent.setup()
  render(<Chat view={turn1View()} api={fakeApi()} />)
  const details = screen.getByRole('button', { name: 'Work details' })
  expect(details).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByTestId('tool-row')).toBeNull()
  expect(screen.getAllByRole('link', { name: 'hello.txt' })[0]).toBeVisible()
  details.focus()
  await user.keyboard('{Enter}')
  expect(toolRows()).toHaveLength(4)
  expect(screen.queryByRole('button', { name: 'Thought' })).toBeNull()
  expect(document.querySelector('.turn-answer .turn-changes + .msg-actions')).toBeInTheDocument()
  expect(document.querySelector('.turn-changes .diff')).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Echo shell ok' }))
  expect(toolRows()[2]).toHaveTextContent('SHELL_OK')
  await user.click(details)
  await user.click(screen.getByRole('button', { name: /Changed 1 file/ }))
  expect(document.querySelector('.turn-changes .diff')).toHaveTextContent('phase1-ok')
  expect(screen.queryByTestId('tool-row')).toBeNull()
})

test('thoughts are opt-in per entry, populated only from non-empty thought chunks', async () => {
  const api = fakeApi()
  let view = applyUpdate(emptyView('s'), {
    sessionUpdate: 'agent_thought_chunk',
    content: { type: 'text', text: '   ' }
  })
  const { rerender } = render(<Chat view={view} api={api} />)
  expect(screen.queryByRole('button', { name: 'Thought' })).toBeNull()
  view = applyUpdate(view, {
    sessionUpdate: 'agent_thought_chunk',
    content: { type: 'text', text: 'pondering deeply' }
  })
  rerender(<Chat view={view} api={api} />)
  expect(screen.queryByText('pondering deeply')).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: 'Thought' }))
  expect(screen.getByText('pondering deeply')).toBeVisible()
})

test('file:/// links in agent text show as local paths', () => {
  render(<Chat view={turn1View()} api={fakeApi()} />)
  const link = screen.getAllByRole('link', { name: 'hello.txt' })[0]
  expect(link).toHaveAttribute('title', expect.stringMatching(/^C:\\Users\\.*\\hello\.txt$/))
})

test('PermissionCard: Allow for this session resolves with remember=true; card shows diff', async () => {
  const api = fakeApi()
  const view = applyHostEvent(turn1View(), {
    kind: 'permission',
    requestKey: 'rk',
    params: { ...fx('permission-write.json'), canRemember: true }
  })
  render(<Chat view={view} api={api} />)
  const card = screen.getByTestId('permission-card')
  expect(within(card).getByText('phase1-ok')).toBeInTheDocument()
  await userEvent.click(within(card).getByRole('button', { name: 'Allow for this session' }))
  expect(api.resolvePermission).toHaveBeenCalledWith('s1', 'rk', 'allow', true)
})

test('PermissionCard: Allow once / Deny, and buttons disappear once resolved', async () => {
  const api = fakeApi()
  let view = applyHostEvent(turn1View(), {
    kind: 'permission',
    requestKey: 'rk',
    params: fx('permission-write.json')
  })
  const { rerender } = render(<Chat view={view} api={api} />)
  await userEvent.click(screen.getByRole('button', { name: 'Allow once' }))
  expect(api.resolvePermission).toHaveBeenCalledWith('s1', 'rk', 'allow', false)
  await userEvent.click(screen.getByRole('button', { name: 'Deny' }))
  expect(api.resolvePermission).toHaveBeenCalledWith('s1', 'rk', 'deny', false)
  view = applyHostEvent(view, {
    kind: 'permission_resolved',
    requestKey: 'rk',
    resolution: 'denied'
  })
  rerender(<Chat view={view} api={api} />)
  expect(screen.queryByRole('button', { name: 'Deny' })).toBeNull()
  const details = screen.getAllByRole('button', { name: 'Work details' }).at(-1)
  await userEvent.click(details as HTMLElement)
  expect(screen.getByTestId('permission-card')).toHaveTextContent('Denied')
})

test('AskCard: Submit stays disabled until every question is answered', async () => {
  const api = fakeApi()
  const view = applyHostEvent(turn1View(), {
    kind: 'ask',
    askId: 'a1',
    questions: [
      { question: 'Q1', options: [{ label: 'A' }, { label: 'B' }] },
      {
        question: 'Q2',
        multiSelect: true,
        options: [{ label: 'x' }, { label: 'y' }, { label: 'z' }]
      }
    ]
  })
  render(<Chat view={view} api={api} />)
  const card = screen.getByTestId('ask-card')
  const next = within(card).getByRole('button', { name: 'Next' })
  expect(next).toBeDisabled()
  expect(within(card).queryByText('Q2')).toBeNull()
  await userEvent.click(within(card).getByLabelText('A'))
  await userEvent.click(next)
  expect(api.answerAsk).not.toHaveBeenCalled()
  const submit = within(card).getByRole('button', { name: 'Submit 2 answers' })
  expect(submit).toBeDisabled()
  await userEvent.click(within(card).getByLabelText('x'))
  await userEvent.click(within(card).getByLabelText('y'))
  expect(submit).toBeEnabled()
  await userEvent.click(submit)
  expect(api.answerAsk).toHaveBeenCalledWith('s1', 'a1', { Q1: 'A', Q2: ['x', 'y'] })
})

test('AskCard is read-only once answered or cancelled', () => {
  let view = applyHostEvent(turn1View(), {
    kind: 'ask',
    askId: 'a1',
    questions: [{ question: 'Q1', options: [{ label: 'A' }, { label: 'B' }] }]
  })
  view = applyHostEvent(view, { kind: 'ask_resolved', askId: 'a1', answers: 'cancelled' })
  render(<Chat view={view} api={fakeApi()} />)
  expect(screen.queryByRole('button', { name: 'Submit' })).toBeNull()
  expect(screen.getByTestId('ask-card')).toHaveTextContent('Cancelled')
})

test('PlanBox shows steps while running, and recap with action buttons', async () => {
  const api = fakeApi()
  let view: SessionView = applyHostEvent(turn1View(), { kind: 'turn_start', text: 'go' })
  view = applyHostEvent(view, {
    kind: 'plan',
    steps: [
      { content: 'Read files', status: 'completed' },
      { content: 'Write summary', status: 'in_progress' }
    ]
  })
  const { rerender } = render(<PlanBox view={view} sessionId="s1" api={api} />)
  expect(screen.getByText('Write summary').closest('li')).toHaveClass('current')
  view = applyHostEvent(view, { kind: 'turn_end', result: { stopReason: 'end_turn' } })
  view = applyHostEvent(view, {
    kind: 'wrapup',
    recap: 'All done here.',
    actions: [{ label: 'Ship it', prompt: 'please ship' }]
  })
  rerender(<PlanBox view={view} sessionId="s1" api={api} />)
  expect(screen.getByText('All done here.')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Ship it' }))
  expect(api.send).toHaveBeenCalledWith('s1', 'please ship')
})

test('exited view shows Agent exited with a Restart button', async () => {
  const api = fakeApi()
  const view = applyHostEvent(turn1View(), { kind: 'agent_exit', code: 1 })
  render(<Chat view={view} api={api} />)
  expect(screen.getByText('Agent exited')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Restart' }))
  expect(api.restartAgent).toHaveBeenCalled()
})

test('Interrupted notice is rendered', () => {
  let view = applyHostEvent(turn1View(), { kind: 'turn_start', text: 'go' })
  view = applyHostEvent(view, { kind: 'turn_end', result: { stopReason: 'cancelled' } })
  render(<Chat view={view} api={fakeApi()} />)
  expect(screen.getByText('Interrupted')).toBeInTheDocument()
})

describe('review comments in user messages', () => {
  const comments: ReviewComment[] = [
    {
      id: 'c1',
      path: 'src/a.ts',
      startLine: 13,
      endLine: 14,
      side: 'new',
      kind: 'addition',
      code: 'const x = 1\nconst y = 2',
      body: 'rename these\nplease'
    },
    {
      id: 'c2',
      path: 'src/b.ts',
      startLine: 5,
      endLine: 5,
      side: 'old',
      kind: 'deletion',
      code: 'removed()',
      body: 'why removed?'
    }
  ]
  const text = withComments(comments, '看看')

  function expectCards(): void {
    expect(screen.getAllByTestId('review-comment-card')).toHaveLength(2)
    expect(screen.getByText(/src\/a\.ts:13–14/)).toBeInTheDocument()
    expect(screen.getByText(/src\/b\.ts:5/)).toBeInTheDocument()
    expect(screen.getByText(/rename these/)).toBeInTheDocument()
    expect(screen.getByText('why removed?')).toBeInTheDocument()
    expect(screen.getByText('看看')).toBeInTheDocument()
    expect(document.body.textContent).not.toContain('review-comments')
  }

  test('user message with comments renders cards', async () => {
    const view = applyHostEvent(turn1View(), { kind: 'turn_start', text })
    render(<Chat view={view} api={fakeApi()} />)
    expectCards()
    expect(screen.queryByText('const x = 1', { exact: false })).toBeNull()
    const toggle = screen.getAllByRole('button', { name: 'Show code' })[0]
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText(/const x = 1/).tagName).toBe('PRE')
  })

  test('replayed message renders the same', () => {
    const a = text.indexOf('<file path="src/a.ts">')
    const b = text.indexOf('</review-comments>')
    const chunks = [text.slice(0, a + 7), text.slice(a + 7, b + 3), text.slice(b + 3)]
    const view = chunks.reduce(
      (v, c) =>
        applyUpdate(v, { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: c } }),
      emptyView('s1', { configOptions: [], tierName: '', cwd: 'C:\\work\\proj' })
    )
    render(<Chat view={view} api={fakeApi()} />)
    expectCards()
  })

  test('a malformed block shows as plain text', () => {
    const bad = '<review-comments>\n<file path="x">\nnope\n</review-comments>\n\nhi'
    const view = applyHostEvent(turn1View(), { kind: 'turn_start', text: bad })
    render(<Chat view={view} api={fakeApi()} />)
    expect(screen.queryByTestId('review-comment-card')).toBeNull()
    expect(document.body.textContent).toContain('<review-comments>')
  })
})

describe('git action messages', () => {
  const target: ActionTarget = {
    owner: 'o',
    repo: 'r',
    branch: 'feat/x',
    base: 'main',
    cwd: 'E:\\proj',
    baseOnOrigin: true,
    onBase: false,
    branchPrefix: 'agy'
  }

  test('action messages render as a chip', async () => {
    const prompt = createPrPrompt(target, { draft: false })
    const view = applyHostEvent(turn1View(), { kind: 'turn_start', text: prompt })
    render(<Chat view={view} api={fakeApi()} />)
    const chip = screen.getByRole('button', { name: '/create-pr' })
    expect(chip).toHaveAttribute('aria-expanded', 'false')
    expect(document.body.textContent).not.toContain('gh pr create')
    await userEvent.click(chip)
    expect(chip).toHaveAttribute('aria-expanded', 'true')
    expect(document.body.textContent).toContain('gh pr create')
  })

  test('draft and commit chips', () => {
    const v1 = applyHostEvent(turn1View(), {
      kind: 'turn_start',
      text: createPrPrompt(target, { draft: true })
    })
    const { unmount } = render(<Chat view={v1} api={fakeApi()} />)
    expect(screen.getByRole('button', { name: '/create-pr --draft' })).toBeInTheDocument()
    unmount()
    const v2 = applyHostEvent(turn1View(), { kind: 'turn_start', text: commitPrompt(target) })
    render(<Chat view={v2} api={fakeApi()} />)
    expect(screen.getByRole('button', { name: '/commit' })).toBeInTheDocument()
  })

  test('pr-created tag renders a card', async () => {
    const api = fakeApi()
    const view = applyUpdate(emptyView('s'), {
      sessionUpdate: 'agent_message_chunk',
      content: {
        type: 'text',
        text: '已建好。\n<pr-created>https://github.com/o/r/pull/12</pr-created>'
      }
    })
    render(<Chat view={view} api={api} />)
    expect(screen.getByText('已建好。')).toBeInTheDocument()
    expect(document.body.textContent).not.toContain('pr-created')
    await userEvent.click(screen.getByRole('button', { name: /PR #12/ }))
    expect(api.openExternal).toHaveBeenCalledWith('https://github.com/o/r/pull/12')
  })

  test('a pr-created tag with anything else stays plain text', () => {
    const view = applyUpdate(emptyView('s'), {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: '<pr-created>nope</pr-created>' }
    })
    render(<Chat view={view} api={fakeApi()} />)
    expect(screen.queryByRole('button', { name: /PR #/ })).toBeNull()
  })
})

test('external approval shows destinations, bounded argument details and no session grant', async () => {
  const api = fakeApi()
  const params = {
    ...fx('permission-write.json'),
    canRemember: false,
    preview: { redacted: true, truncated: true, conflict: true },
    toolCall: {
      name: 'mcp_demo_go',
      title: 'Visit',
      toolCallId: 't',
      args: { url: 'https://example.invalid', method: 'GET', key: '••••' }
    }
  }
  const view = applyHostEvent(emptyView('s1'), { kind: 'permission', requestKey: 'm', params })
  render(<Chat view={view} api={api} />)
  const card = within(screen.getByTestId('permission-card'))
  expect(card.getByText('https://example.invalid')).toBeVisible()
  expect(card.getByText('GET')).toBeVisible()
  expect(card.queryByRole('button', { name: 'Allow for this session' })).toBeNull()
  expect(card.getByText(/••••/)).toBeVisible()
  await userEvent.click(card.getByText(/View arguments/))
  expect(card.getByText(/••••/)).not.toBeVisible()
  await userEvent.click(card.getByText(/View arguments/))
  expect(card.getByText(/••••/)).toBeVisible()
  expect(card.getByText(/truncated/i)).toBeVisible()
  expect(card.getByText(/disagree/i)).toBeVisible()
  await userEvent.click(card.getByRole('button', { name: 'Allow once' }))
  expect(api.resolvePermission).toHaveBeenCalledWith('s1', 'm', 'allow', false)
})

test('deny-only, cancel-only and sensitive approvals expose only valid actions', async () => {
  const api = fakeApi()
  const params = { ...fx('permission-write.json'), canRemember: false }
  const build = (options: unknown[]) =>
    applyHostEvent(emptyView('s1'), {
      kind: 'permission',
      requestKey: 'r',
      params: { ...params, options }
    })
  const { rerender } = render(<Chat view={build([params.options[1]])} api={api} />)
  const card = within(screen.getByTestId('permission-card'))
  expect(card.queryByRole('button', { name: /Allow/ })).toBeNull()
  await userEvent.click(card.getByRole('button', { name: 'Deny' }))
  expect(api.resolvePermission).toHaveBeenCalledWith('s1', 'r', 'deny', false)
  rerender(<Chat view={build([])} api={api} />)
  await userEvent.click(card.getByRole('button', { name: 'Cancel' }))
  expect(api.resolvePermission).toHaveBeenCalledWith('s1', 'r', 'cancelled', false)
  rerender(<Chat view={build(params.options)} api={api} />)
  expect(card.queryByRole('button', { name: 'Allow for this session' })).toBeNull()
  expect(card.getByRole('button', { name: 'Allow once' })).toBeVisible()
})

test('worker recovery and loss notices are localized in EN and ZH without raw codes', () => {
  let view = applyHostEvent(emptyView('s1'), { kind: 'notice', text: 'WORKER_RECOVERED' })
  view = applyHostEvent(view, { kind: 'turn_error', message: 'WORKER_LOST' })
  const { unmount } = render(<Chat view={view} api={fakeApi()} />)
  expect(
    screen.getByText('Session process restarted and was automatically reloaded.')
  ).toBeVisible()
  expect(
    screen.getByText(
      'Session process exited unexpectedly mid-turn. Your next message will reload the session automatically.'
    )
  ).toBeVisible()
  expect(document.body.textContent).not.toContain('WORKER_RECOVERED')
  expect(document.body.textContent).not.toContain('WORKER_LOST')
  unmount()

  render(
    <I18nProvider initial="zh">
      <Chat view={view} api={fakeApi()} />
    </I18nProvider>
  )
  expect(screen.getByText('会话进程已重启，已自动重新加载。')).toBeVisible()
  expect(
    screen.getByText('会话进程在回合中途意外退出，发送下一条消息时将自动重新加载会话。')
  ).toBeVisible()
})
