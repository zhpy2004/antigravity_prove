import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AskCard } from '../../src/renderer/src/components/AskCard'
import { applyHostEvent, emptyView } from '../../src/shared/transcript'
import type { TranscriptItem } from '../../src/shared/types'
import { fakeApi } from './helpers'

const questions = [{ question: 'Red or Blue?', options: [{ label: 'Red' }, { label: 'Blue' }] }]

test('ask_deferred marks the card as waiting, and a turn end does not cancel it', () => {
  let v = applyHostEvent(emptyView('s1'), { kind: 'turn_start', text: 'go' })
  v = applyHostEvent(v, { kind: 'ask', askId: 'a1', questions })
  v = applyHostEvent(v, { kind: 'ask_deferred', askId: 'a1' })
  v = applyHostEvent(v, { kind: 'turn_end', result: { stopReason: 'end_turn' } })
  const item = v.items.find((i) => i.id === 'a1') as Extract<TranscriptItem, { type: 'ask' }>
  expect(item.deferred).toBe(true)
  expect(item.answers).toBeUndefined()
})

test('a deferred card says the answer will go out as a new message, and still submits', async () => {
  const api = fakeApi()
  const item = { type: 'ask', id: 'a1', questions, deferred: true } as const
  render(<AskCard item={item} sessionId="s1" api={api} />)
  expect(screen.getByText(/sent as a new message/i)).toBeInTheDocument()
  await userEvent.click(screen.getByLabelText('Blue'))
  await userEvent.click(screen.getByRole('button', { name: 'Submit' }))
  expect(api.answerAsk).toHaveBeenCalledWith('s1', 'a1', { 'Red or Blue?': 'Blue' })
})

test('custom choices preserve drafts and submit only checked, nonblank answers, including after defer', async () => {
  const user = userEvent.setup()
  const api = fakeApi()
  const item = {
    type: 'ask' as const,
    id: 'a2',
    questions: [
      ...questions,
      { question: 'Sizes?', multiSelect: true, options: [{ label: 'S' }, { label: 'M' }] }
    ]
  }
  const { rerender } = render(<AskCard item={item} sessionId="s1" api={api} />)
  const other = screen.getByRole('radio', { name: /Other/ })
  await user.click(other)
  const custom = screen.getByRole('textbox', { name: /Red or Blue/ })
  expect(custom).toHaveFocus()
  await user.type(custom, '  Green ')
  await user.click(screen.getByLabelText('Blue'))
  expect(custom).not.toBeInTheDocument()
  await user.click(other)
  expect(screen.getByRole('textbox')).toHaveValue('  Green ')
  await user.click(screen.getByRole('button', { name: 'Next' }))
  const submit = screen.getByRole('button', { name: 'Submit 2 answers' })
  await user.click(screen.getByLabelText('S'))
  const extra = screen.getByRole('checkbox', { name: /Other/ })
  await user.click(extra)
  await user.type(screen.getByRole('textbox', { name: /Sizes/ }), '   ')
  expect(submit).toBeDisabled()
  await user.type(screen.getByRole('textbox', { name: /Sizes/ }), 'XL')
  rerender(<AskCard item={{ ...item, deferred: true }} sessionId="s1" api={api} />)
  await user.click(submit)
  const answers = { 'Red or Blue?': 'Green', 'Sizes?': ['S', 'XL'] }
  expect(api.answerAsk).toHaveBeenCalledWith('s1', 'a2', answers)
  rerender(<AskCard item={{ ...item, answers }} sessionId="s1" api={api} />)
  expect(screen.queryByText('Green')).toBeNull()
  await user.click(screen.getByRole('button', { name: /Answered 2 questions/ }))
  expect(screen.getByText('Green')).toBeInTheDocument()
  expect(screen.queryByText('S, XL')).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Next' }))
  expect(screen.getByText('S, XL')).toBeInTheDocument()
  expect(screen.queryByRole('textbox')).toBeNull()
})

test('Enter advances only from the options, and failed submissions preserve the full draft', async () => {
  const user = userEvent.setup()
  const api = fakeApi()
  api.answerAsk.mockRejectedValueOnce(new Error('Temporary error'))
  const item = {
    type: 'ask' as const,
    id: 'a3',
    questions: [
      { question: 'Where? (Choose one)', options: [{ label: 'Home (recommended)' }] },
      ...questions
    ]
  }
  render(<AskCard item={item} sessionId="s1" api={api} />)
  await user.click(screen.getByRole('radio', { name: /Home/ }))
  await user.keyboard('{Enter}')
  expect(screen.getByRole('heading', { name: 'Red or Blue?' })).toHaveFocus()
  expect(api.answerAsk).not.toHaveBeenCalled()
  await user.click(screen.getByRole('radio', { name: /Other/ }))
  await user.keyboard('Green{Enter}Yellow')
  const values = { 'Where? (Choose one)': 'Home (recommended)', 'Red or Blue?': 'Green\nYellow' }
  expect(screen.getByRole('textbox')).toHaveValue(values['Red or Blue?'])
  expect(api.answerAsk).not.toHaveBeenCalled()
  const submit = screen.getByRole('button', { name: 'Submit 2 answers' })
  await user.click(submit)
  expect(await screen.findByText(/Could not submit/)).toBeVisible()
  expect(api.answerAsk).toHaveBeenCalledWith('s1', 'a3', values)
  await user.click(screen.getByRole('button', { name: 'Previous' }))
  expect(screen.getByRole('radio', { name: /Home/ })).toBeChecked()
  await user.click(screen.getByRole('button', { name: 'Next' }))
  expect(screen.getByRole('textbox')).toHaveValue('Green\nYellow')
  await user.click(screen.getByRole('button', { name: 'Submit 2 answers' }))
  expect(api.answerAsk).toHaveBeenCalledTimes(2)
  expect(api.answerAsk).toHaveBeenLastCalledWith('s1', 'a3', values)
})
