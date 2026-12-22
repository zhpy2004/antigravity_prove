import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Chat } from '../../src/renderer/src/components/Chat'
import { Markdown } from '../../src/renderer/src/components/Markdown'
import { ToolRow } from '../../src/renderer/src/components/ToolRow'
import { applyHostEvent } from '../../src/shared/transcript'
import type { ToolItem } from '../../src/shared/types'
import { fakeApi, turn1View } from './helpers'

test('M5: javascript: links are sanitized, file: links keep their local path', () => {
  render(<Markdown text={'[bad](javascript:alert(1)) and [ok](file:///C:/a%20b/x.txt)'} />)
  const bad = screen.getByText('bad').closest('a')
  expect(bad?.getAttribute('href') ?? '').not.toMatch(/^javascript:/i)
  expect(screen.getByRole('link', { name: 'ok' })).toHaveAttribute('title', 'C:\\a b\\x.txt')
})

test('M8: a tool row with an empty title falls back to the tool name', () => {
  const item: ToolItem = {
    type: 'tool',
    id: 't',
    name: 'grep_search',
    kind: 'search',
    status: 'completed',
    title: '',
    paths: [],
    diffs: []
  }
  render(<ToolRow item={item} />)
  expect(screen.getByTestId('tool-row')).toHaveTextContent('grep_search')
})

test('M9: two questions are answered independently even with similar setup', async () => {
  const api = fakeApi()
  const view = applyHostEvent(turn1View(), {
    kind: 'ask',
    askId: 'a1',
    questions: [
      { question: 'Pick one', options: [{ label: 'A' }, { label: 'B' }] },
      { question: 'Pick one (2)', options: [{ label: 'A' }, { label: 'B' }] }
    ]
  })
  render(<Chat view={view} api={api} />)
  const card = screen.getByTestId('ask-card')
  const step = within(card)
  expect(step.getAllByRole('group')).toHaveLength(1)
  await userEvent.click(step.getByLabelText('A'))
  await userEvent.click(step.getByRole('button', { name: 'Next' }))
  expect(step.getByLabelText('A')).not.toBeChecked()
  await userEvent.click(step.getByLabelText('B'))
  await userEvent.click(step.getByRole('button', { name: 'Previous' }))
  expect(step.getByLabelText('A')).toBeChecked()
  await userEvent.click(step.getByRole('button', { name: 'Next' }))
  expect(step.getByLabelText('B')).toBeChecked()
  await userEvent.click(step.getByRole('button', { name: 'Submit 2 answers' }))
  expect(api.answerAsk).toHaveBeenCalledWith('s1', 'a1', { 'Pick one': 'A', 'Pick one (2)': 'B' })
})
