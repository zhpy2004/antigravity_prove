import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Chat } from '../../src/renderer/src/components/Chat'
import { summarizeChanges } from '../../src/renderer/src/components/turn-changes'
import { applyHostEvent, emptyView } from '../../src/shared/transcript'
import type { ToolItem, TranscriptItem } from '../../src/shared/types'
import { fakeApi, fx } from './helpers'

function tool(id: string, overrides: Partial<ToolItem> = {}): ToolItem {
  return {
    type: 'tool',
    name: 'read',
    id,
    title: id,
    kind: 'read',
    paths: [`${id}.ts`],
    diffs: [],
    status: 'completed',
    ...overrides
  }
}

const prompt: TranscriptItem = { type: 'user', id: 'q', text: 'Check files' }
const intro: TranscriptItem = { type: 'agent', id: 'a', text: 'First I will check.' }
const answer: TranscriptItem = { type: 'agent', id: 'b', text: 'All done.' }

test('live steps stream directly without an outer fold; completed turns fold everything before the final answer', async () => {
  const api = fakeApi()
  const user = userEvent.setup()
  const command = tool('test', { kind: 'execute', title: 'Run tests', paths: [] })
  const items: TranscriptItem[] = [
    prompt,
    intro,
    { type: 'thought', id: 'thought', text: 'Returned by the agent' },
    tool('one'),
    tool('two'),
    { type: 'agent', id: 'update', text: 'Running checks next.' },
    { ...command, status: 'in_progress' }
  ]
  const live = emptyView('s', { running: true, items })
  const { rerender } = render(<Chat view={live} api={api} />)
  expect(document.querySelector('.turn-activity')).toBeNull()
  expect(screen.getByText(intro.text)).toBeVisible()
  expect(screen.getByText('Running checks next.')).toBeVisible()
  expect(screen.getByText('Run tests')).toBeVisible()
  expect(screen.queryByLabelText('Working')).toBeNull()
  expect(screen.queryByText('Returned by the agent')).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Thought' }))
  expect(screen.getByText('Returned by the agent')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Read 2 files' }))
  expect(screen.getByText('Read one.ts')).toBeVisible()
  const finished = applyHostEvent(
    { ...live, items: [...items.slice(0, -1), command, answer] },
    {
      kind: 'turn_end',
      durationMs: 84999,
      result: { stopReason: 'end_turn' }
    }
  )
  expect(prompt).not.toHaveProperty('durationMs')
  rerender(<Chat view={finished} api={api} />)
  const history = screen.getByRole('button', { name: 'Worked for 1m 24s' })
  expect(history).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByText(intro.text)).toBeNull()
  expect(screen.queryByText('Running checks next.')).toBeNull()
  expect(screen.getByText(answer.text)).toBeVisible()
  await user.click(history)
  expect(screen.getByText(intro.text)).toBeVisible()
  expect(screen.getByText('Running checks next.')).toBeVisible()
  expect(screen.getByText('Run tests')).toBeVisible()
  const next = applyHostEvent(finished, { kind: 'turn_start', text: 'Next' })
  rerender(<Chat view={next} api={api} />)
  expect(history).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByLabelText('Working')).toBeVisible()
  rerender(<Chat view={{ ...finished, sessionId: 'another' }} api={api} />)
  expect(screen.getByRole('button', { name: 'Worked for 1m 24s' })).toHaveAttribute(
    'aria-expanded',
    'false'
  )
})

test('failed tools, approvals, questions and notices stay in sequence outside activity', async () => {
  const view = emptyView('s', {
    items: [
      prompt,
      tool('one'),
      tool('failed', {
        status: 'failed',
        name: 'mcp_agyhost_update_plan',
        paths: [],
        kind: 'other'
      }),
      tool('test', { kind: 'execute', exitCode: 1, output: 'Failure log', paths: [] }),
      { type: 'permission', id: 'r', params: fx('permission-write.json') },
      { type: 'notice', id: 'n', text: 'Interrupted' },
      { type: 'ask', id: 'ask', questions: [{ question: 'Continue?', options: [] }] },
      tool('two'),
      answer
    ]
  })
  render(<Chat view={view} api={fakeApi()} />)
  expect(screen.getAllByRole('button', { name: 'Work details' })).toHaveLength(2)
  expect(screen.getByText('Failed')).toBeVisible()
  expect(screen.getByTestId('permission-card')).toBeVisible()
  expect(screen.getByText('Continue?')).toBeVisible()
  expect(screen.getByText('Interrupted')).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: /Exit code 1/ }))
  expect(screen.getByText(/Failure log/)).toBeVisible()
})

test('nothing to fold in a plain reply, no time guessed, no diff from a failed edit', () => {
  const view = emptyView('s', {
    items: [
      prompt,
      answer,
      tool('bad', {
        status: 'failed',
        diffs: [{ path: 'file', newText: 'never applied' }]
      })
    ]
  })
  render(<Chat view={view} api={fakeApi()} />)
  expect(screen.getByText(answer.text)).toBeVisible()
  expect(screen.queryByRole('button', { name: /Work details|Worked for|Changed/ })).toBeNull()
})

test('count only changed lines, merge a chain of edits and drop reverted files without mutating input', () => {
  const edits = [
    { path: 'a', oldText: 'one\r\ntwo\r\nthree\r\nfour\r\n', newText: '1\ntwo\n3\nfour\n' },
    { path: 'b', newText: 'first\n' },
    { path: 'a', oldText: '1\ntwo\n3\nfour\n', newText: '1\ntwo\n3\nfour\n5\n' },
    { path: 'b', oldText: 'first\n', newText: '' },
    { path: 'c', oldText: 'last line', newText: '' }
  ]
  const result = summarizeChanges(edits)
  expect(result.files).toBe(2)
  expect(result.totals).toEqual({ added: 3, removed: 3 })
  expect(result.edits[0].changes?.map((line) => line.text)).toEqual(['one', '1', 'three', '3', '5'])
  expect(edits[0].newText).toBe('1\ntwo\n3\nfour\n')
})

test('unrelated snippets count as one file and oversized comparisons omit totals', () => {
  const snippets = [
    { path: 'a', newText: 'one\n' },
    { path: 'a', oldText: 'two', newText: '' }
  ]
  expect(summarizeChanges(snippets)).toMatchObject({ files: 1, totals: { added: 1, removed: 1 } })
  const large = { path: 'huge', oldText: 'a\n'.repeat(1100), newText: 'b\n'.repeat(1100) }
  expect(summarizeChanges([...snippets, large]).totals).toBeUndefined()
})

test('any pending or in-progress tool in the current turn hides the generic spinner and exposes live-row details', async () => {
  const onOpenActivity = vi.fn()
  const cmd = tool('cmd', {
    kind: 'execute',
    status: 'pending',
    title: 'npm test -- git-service',
    paths: [],
    startedAt: Date.now()
  })
  const view = emptyView('s', {
    running: true,
    items: [
      prompt,
      cmd,
      tool('done-read', { status: 'completed' }),
      { type: 'thought', id: 'th', text: 'Waiting for tests' }
    ]
  })
  const { rerender } = render(<Chat view={view} api={fakeApi()} onOpenActivity={onOpenActivity} />)
  expect(screen.queryByLabelText('Working')).toBeNull()
  const row = screen.getAllByTestId('tool-row')[0]
  expect(row).toHaveClass('live-row')
  expect(within(row).getByText('npm test -- git-service')).toBeVisible()
  await userEvent.click(within(row).getByRole('button', { name: /Details/ }))
  expect(onOpenActivity).toHaveBeenCalledWith(expect.objectContaining({ id: 'cmd' }))

  const thinkingOnly = emptyView('s', {
    running: true,
    items: [prompt, { type: 'thought', id: 'th2', text: 'Considering options' }]
  })
  rerender(<Chat view={thinkingOnly} api={fakeApi()} />)
  expect(screen.getByLabelText('Working')).toHaveTextContent('Thinking…')
})

test('single-thought zero-tool finished turn uses one Thought disclosure even with durationMs', async () => {
  const view = emptyView('s', {
    items: [
      { ...prompt, durationMs: 4200 },
      { type: 'thought', id: 'th', text: 'Only one thought needed' },
      answer
    ]
  })
  render(<Chat view={view} api={fakeApi()} />)
  expect(screen.queryByRole('button', { name: /Worked for/ })).toBeNull()
  const toggle = screen.getByRole('button', { name: 'Thought' })
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await userEvent.click(toggle)
  expect(screen.getByText('Only one thought needed')).toBeVisible()
})

test('auto-approved permissions do not break adjacent same-kind tool grouping', async () => {
  const perm = {
    type: 'permission' as const,
    id: 'p-auto',
    resolution: 'auto' as const,
    params: {
      ...fx('permission-write.json'),
      toolCall: {
        toolCallId: 'two',
        name: 'read_file',
        kind: 'read' as const,
        title: 'Read two.ts'
      }
    }
  }
  const view = emptyView('s', {
    items: [prompt, tool('one'), perm, tool('two'), answer]
  })
  render(<Chat view={view} api={fakeApi()} />)
  await userEvent.click(screen.getByRole('button', { name: 'Work details' }))
  expect(screen.getByRole('button', { name: 'Read 2 files' })).toBeVisible()
  expect(screen.getByTestId('permission-card')).toHaveTextContent('Allowed automatically')
})

test('resolved manual approvals fold and answered asks stay inline without splitting a completed turn', async () => {
  const view = emptyView('s', {
    items: [
      { ...prompt, durationMs: 42000 },
      intro,
      tool('one'),
      {
        type: 'permission',
        id: 'p-manual',
        resolution: 'allowed',
        params: fx('permission-write.json')
      },
      {
        type: 'ask',
        id: 'ask-done',
        questions: [{ question: 'Delete logs?', options: [{ label: 'Keep' }] }],
        answers: { 'Delete logs?': 'Keep' }
      },
      tool('two'),
      answer
    ]
  })
  render(<Chat view={view} api={fakeApi()} />)
  const summary = screen.getByRole('button', { name: 'Worked for 42s' })
  expect(summary).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByRole('button', { name: 'Work details' })).toBeNull()
  expect(screen.queryByTestId('permission-card')).toBeNull()
  expect(screen.getByRole('button', { name: /Answered 1 question/ })).toBeVisible()
  await userEvent.click(summary)
  expect(screen.getByTestId('permission-card')).toHaveTextContent('Allowed')
  expect(screen.getByText('Read one.ts')).toBeVisible()
  expect(screen.getByText('Read two.ts')).toBeVisible()
})

test('trailing failed tool after final reply keeps turn-answer, changes card, and actions attached', () => {
  const view = emptyView('s', {
    items: [
      prompt,
      tool('edit-1', {
        kind: 'edit',
        paths: ['a.ts'],
        diffs: [{ path: 'a.ts', oldText: 'old\n', newText: 'new\n' }]
      }),
      answer,
      tool('lint', {
        kind: 'execute',
        exitCode: 1,
        output: 'Lint error',
        paths: []
      })
    ]
  })
  render(<Chat view={view} api={fakeApi()} />)
  const answerEl = document.querySelector('.msg.agent.turn-answer')
  expect(answerEl).not.toBeNull()
  expect(within(answerEl as HTMLElement).getByText(answer.text)).toBeVisible()
  expect(
    within(answerEl as HTMLElement).getByRole('button', { name: /Changed 1 file/ })
  ).toBeVisible()
  expect(within(answerEl as HTMLElement).getByRole('button', { name: 'Copy' })).toBeVisible()
  expect(screen.getByRole('button', { name: /Exit code 1/ })).toBeVisible()
})
