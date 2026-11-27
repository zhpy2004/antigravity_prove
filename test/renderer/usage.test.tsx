import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { UsageSection } from '../../src/renderer/src/settings/UsageSection'
import type { HostState } from '../../src/renderer/src/host-store'
import type { AgyCliResult } from '../../src/shared/agy-cli-data'
import { DEFAULT_SETTINGS } from '../../src/shared/app-settings'
import { fakeApi, fx } from './helpers'

const USAGE = fx('agy-cli/usage.json')
const okUsage: AgyCliResult = {
  ok: true,
  command: 'usage',
  data: USAGE.command.data,
  text: USAGE.response,
  fetchedAt: Date.parse('2026-11-27T08:00:00Z')
}
const hostWith = (cli: HostState['cli'] = {}): HostState => ({
  settings: DEFAULT_SETTINGS,
  loaded: true,
  updateSettings: vi.fn(async () => {}),
  agent: { info: null, loggedOut: false },
  cli,
  refreshCli: vi.fn(async () => {})
})

afterEach(() => vi.useRealTimers())

test('one card per group, one bar per bucket, with reset times from agy', () => {
  vi.useFakeTimers({ now: Date.parse('2026-11-27T08:00:00Z'), toFake: ['Date'] })
  render(<UsageSection api={fakeApi()} host={hostWith({ usage: okUsage })} />)
  expect(screen.getByText(/share a weekly limit and a 5-hour limit/)).toBeInTheDocument()
  const gemini = screen.getByRole('region', { name: 'Gemini Models' })
  const bar = within(gemini).getByRole('progressbar', { name: 'Weekly Limit Remaining' })
  expect(bar).toHaveAttribute('aria-valuenow', '0')
  expect(gemini).toHaveTextContent('0%')
  expect(gemini).toHaveTextContent('Resets in 6d 2h')
  expect(within(gemini).getByText(/hit your weekly limit/)).toBeInTheDocument()
  const other = screen.getByRole('region', { name: 'Claude and GPT models' })
  expect(
    within(other)
      .getAllByRole('progressbar')
      .map((b) => b.getAttribute('aria-valuenow'))
  ).toEqual(['100', '100'])
  expect(within(other).getAllByText('Not started yet')).toHaveLength(2)
  expect(other).toHaveTextContent('Claude Sonnet 4.6, Claude Opus 4.6, GPT-OSS 120B')
})

test('asks agy on open (cached) and on Refresh (forced); shows a wait note meanwhile', async () => {
  const host = hostWith()
  render(<UsageSection api={fakeApi()} host={host} />)
  expect(screen.getByText('Asking agy… (about 8 s)')).toBeInTheDocument()
  expect(host.refreshCli).toHaveBeenCalledWith('usage', false)
  await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  expect(host.refreshCli).toHaveBeenCalledWith('usage', true)
})

test('refreshes every 5 minutes while open', () => {
  vi.useFakeTimers()
  const host = hostWith({ usage: okUsage })
  const { unmount } = render(<UsageSection api={fakeApi()} host={host} />)
  expect(host.refreshCli).toHaveBeenCalledTimes(1)
  act(() => {
    vi.advanceTimersByTime(5 * 60_000)
  })
  expect(host.refreshCli).toHaveBeenLastCalledWith('usage', true)
  expect(host.refreshCli).toHaveBeenCalledTimes(2)
  unmount()
  act(() => {
    vi.advanceTimersByTime(5 * 60_000)
  })
  expect(host.refreshCli).toHaveBeenCalledTimes(2)
})

test('API-key logins and unreadable output get a plain explanation', () => {
  const fail = (reason: string, text = ''): HostState['cli'] => ({
    usage: { ok: false, command: 'usage', reason: reason as never, text, fetchedAt: 1 }
  })
  const { rerender } = render(
    <UsageSection api={fakeApi()} host={hostWith(fail('no-account-quota'))} />
  )
  expect(screen.getByText(/no account quota.*AI Studio/i)).toBeInTheDocument()
  rerender(<UsageSection api={fakeApi()} host={hostWith(fail('unparsed', 'odd output'))} />)
  expect(screen.getByText('odd output')).toBeInTheDocument()
})

test("the app's own stats: turns and time per day and per model", async () => {
  const api = fakeApi()
  const day = new Date(2026, 10, 26, 10).getTime()
  api.usageLog.mockResolvedValue([
    {
      at: day,
      sessionId: 's',
      model: 'Claude Sonnet 4.6 (Thinking)',
      durationMs: 60_000,
      stopReason: 'end_turn',
      toolCalls: 1,
      quotaError: false
    },
    {
      at: day + 1000,
      sessionId: 's',
      model: 'Gemini 3.8 Flash',
      durationMs: 30_000,
      stopReason: 'error',
      toolCalls: 0,
      quotaError: true
    }
  ])
  render(<UsageSection api={api} host={hostWith({ usage: okUsage })} />)
  expect(api.usageLog).toHaveBeenCalledWith(7)
  const days = await screen.findByRole('table', { name: 'By day' })
  expect(within(days).getByText('2026-11-26')).toBeInTheDocument()
  expect(within(days).getAllByRole('row')[1]).toHaveTextContent(/2026-11-26\s*2\s*1m 30s\s*1/)
  const models = screen.getByRole('table', { name: 'By model' })
  expect(within(models).getByText('Claude Sonnet 4.6 (Thinking)')).toBeInTheDocument()
})

test('no turns recorded yet', async () => {
  render(<UsageSection api={fakeApi()} host={hostWith({ usage: okUsage })} />)
  expect(await screen.findByText('No turns recorded yet')).toBeInTheDocument()
})
