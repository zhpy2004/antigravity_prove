import { render, screen } from '@testing-library/react'
import { Chat } from '../../src/renderer/src/components/Chat'
import { applyHostEvent, emptyView } from '../../src/shared/transcript'
import type { TranscriptItem } from '../../src/shared/types'
import { fakeApi } from './helpers'

const QUOTA =
  'RESOURCE_EXHAUSTED (code 429): Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 147h10m53s.'

afterEach(() => vi.useRealTimers())

test('a quota error notice remembers when the quota resets', () => {
  const now = Date.parse('2026-11-27T08:00:00Z')
  vi.useFakeTimers({ now, toFake: ['Date'] })
  const v = applyHostEvent(emptyView('s1'), { kind: 'turn_error', message: QUOTA })
  const notice = v.items.at(-1) as Extract<TranscriptItem, { type: 'notice' }>
  expect(notice.resetAt).toBe(now + (147 * 3600 + 10 * 60 + 53) * 1000)
  const other = applyHostEvent(emptyView('s1'), { kind: 'turn_error', message: 'boom' })
  expect((other.items.at(-1) as { resetAt?: number }).resetAt).toBeUndefined()
})

test("the notice adds the local reset time after agy's message", () => {
  const resetAt = Date.parse('2026-12-03T10:47:47Z')
  const v = {
    ...emptyView('s1'),
    items: [{ type: 'notice' as const, id: 'n', text: `Error: ${QUOTA}`, resetAt }]
  }
  render(<Chat view={v} mode="normal" api={fakeApi()} />)
  const local = new Date(resetAt).toLocaleString()
  expect(screen.getByText(/Individual quota reached/)).toHaveTextContent(
    `Resets in 147h10m53s. (Quota resets at ${local}, your time.)`
  )
})

test('other errors are unchanged', () => {
  const v = {
    ...emptyView('s1'),
    items: [{ type: 'notice' as const, id: 'n', text: 'Error: boom' }]
  }
  render(<Chat view={v} mode="normal" api={fakeApi()} />)
  expect(screen.getByText('Error: boom')).toBeInTheDocument()
})
