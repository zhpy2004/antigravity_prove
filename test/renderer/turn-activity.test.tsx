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

test('live progress, adjacent groups, measured time and the final answer have distinct roles', async () => {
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
  expect(screen.getByText(intro.text)).toBeVisible()
  expect(screen.getByText('Run tests')).toBeVisible()
  expect(screen.queryByLabelText('Working')).toBeNull()
  const progress = screen.getByRole('button', { name: 'Read 2 files' })
  await user.click(progress)
  expect(screen.getByText('Running checks next.')).toBeVisible()
  expect(screen.queryByText('Returned by the agent')).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Thought' }))
  expect(screen.getByText('Returned by the agent')).toBeVisible()
  const details = within(document.querySelector('.turn-activity .activity-trail') as HTMLElement)
  await user.click(details.getByRole('button', { name: 'Read 2 files' }))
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
  expect(screen.getByText(answer.text)).toBeVisible()
  expect(screen.queryByText('Running checks next.')).toBeNull()
  await user.click(history)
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
