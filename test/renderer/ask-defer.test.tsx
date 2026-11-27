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
