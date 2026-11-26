import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Chat } from '../../src/renderer/src/components/Chat'
import { PlanBox } from '../../src/renderer/src/components/PlanBox'
import { applyHostEvent, applyUpdate } from '../../src/shared/transcript'
import type { SessionView } from '../../src/shared/types'
import { fakeApi, fx, turn1View } from './helpers'

const toolRows = () => screen.getAllByTestId('tool-row')

test('Normal shows one-line tool summaries, Verbose expands output and diffs', () => {
  const api = fakeApi()
  const view = turn1View()
  const { rerender } = render(<Chat view={view} mode="normal" api={api} />)
  expect(toolRows()).toHaveLength(4)
  expect(screen.getByText('Echo shell ok')).toBeInTheDocument()
  for (const row of toolRows()) {
    expect(row.textContent).not.toContain('SHELL_OK')
    expect(row.textContent).not.toContain('phase1-ok')
  }
  rerender(<Chat view={view} mode="verbose" api={api} />)
  const text = toolRows()
    .map((r) => r.textContent)
    .join('\n')
  expect(text).toContain('SHELL_OK')
  expect(text).toContain('phase1-ok')
})

test('thought items are visible only in thinking and verbose modes', () => {
  const api = fakeApi()
  const view = applyUpdate(turn1View(), {
    sessionUpdate: 'agent_thought_chunk',
    content: { type: 'text', text: 'pondering deeply' }
  })
  const { rerender } = render(<Chat view={view} mode="normal" api={api} />)
  expect(screen.queryByText('pondering deeply')).toBeNull()
  rerender(<Chat view={view} mode="thinking" api={api} />)
  expect(screen.getByText('pondering deeply')).toBeInTheDocument()
  rerender(<Chat view={view} mode="verbose" api={api} />)
  expect(screen.getByText('pondering deeply')).toBeInTheDocument()
})

test('file:/// links in agent text show as local paths', () => {
  render(<Chat view={turn1View()} mode="normal" api={fakeApi()} />)
  const link = screen.getAllByRole('link', { name: 'hello.txt' })[0]
  expect(link).toHaveAttribute('title', expect.stringMatching(/^C:\\Users\\.*\\hello\.txt$/))
})

test('PermissionCard: Allow for this session resolves with remember=true; card shows diff', async () => {
  const api = fakeApi()
  const view = applyHostEvent(turn1View(), {
    kind: 'permission',
    requestKey: 'rk',
    params: fx('permission-write.json')
  })
  render(<Chat view={view} mode="normal" api={api} />)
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
  const { rerender } = render(<Chat view={view} mode="normal" api={api} />)
  await userEvent.click(screen.getByRole('button', { name: 'Allow once' }))
  expect(api.resolvePermission).toHaveBeenCalledWith('s1', 'rk', 'allow', false)
  await userEvent.click(screen.getByRole('button', { name: 'Deny' }))
  expect(api.resolvePermission).toHaveBeenCalledWith('s1', 'rk', 'deny', false)
  view = applyHostEvent(view, {
    kind: 'permission_resolved',
    requestKey: 'rk',
    resolution: 'denied'
  })
  rerender(<Chat view={view} mode="normal" api={api} />)
  expect(screen.queryByRole('button', { name: 'Deny' })).toBeNull()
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
  render(<Chat view={view} mode="normal" api={api} />)
  const card = screen.getByTestId('ask-card')
  const submit = within(card).getByRole('button', { name: 'Submit' })
  await userEvent.click(within(card).getByLabelText('A'))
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
  render(<Chat view={view} mode="normal" api={fakeApi()} />)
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
  render(<Chat view={view} mode="normal" api={api} />)
  expect(screen.getByText('Agent exited')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Restart' }))
  expect(api.restartAgent).toHaveBeenCalled()
})

test('Interrupted notice is rendered', () => {
  let view = applyHostEvent(turn1View(), { kind: 'turn_start', text: 'go' })
  view = applyHostEvent(view, { kind: 'turn_end', result: { stopReason: 'cancelled' } })
  render(<Chat view={view} mode="normal" api={fakeApi()} />)
  expect(screen.getByText('Interrupted')).toBeInTheDocument()
})
