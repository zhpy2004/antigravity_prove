import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { UsageSection } from '../../src/renderer/src/settings/UsageSection'
import type { HostState } from '../../src/renderer/src/host-store'
import type { AgyCliResult } from '../../src/shared/agy-cli-data'
import { DEFAULT_SETTINGS } from '../../src/shared/app-settings'
import { DailyBars, TrendChart } from '../../src/renderer/src/components/charts'
import type { UsageEntry } from '../../src/shared/usage-summary'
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
  catalog: null,
  catalogRefresh: { state: 'idle' },
  refreshCatalog: vi.fn(async () => ({ catalog: null, usage: okUsage, ok: true })),
  quotaRefresh: { state: 'idle' },
  refreshQuota: vi.fn(async () => okUsage),
  cli,
  refreshCli: vi.fn(async () => {})
})

afterEach(() => vi.useRealTimers())

test('one block per group, one card per window; a single window spans the row', () => {
  vi.useFakeTimers({ now: Date.parse('2026-11-27T08:00:00Z'), toFake: ['Date'] })
  render(<UsageSection api={fakeApi()} host={hostWith({ usage: okUsage })} />)
  expect(screen.getByText(/share a weekly limit and a 5-hour limit/)).toBeInTheDocument()
  const gemini = screen.getByRole('region', { name: 'Gemini Models' })
  const cards = gemini.querySelectorAll('.quota-card')
  expect(cards).toHaveLength(1)
  expect(cards[0]).toHaveClass('single', 'used-up')
  expect(cards[0]).not.toHaveClass('empty')
  expect(within(gemini).getByRole('progressbar', { name: 'Weekly' })).toHaveAttribute(
    'aria-valuenow',
    '100'
  )
  expect(gemini).toHaveTextContent('0% left')
  expect(gemini).toHaveTextContent('Resets in 6d 2h')
  expect(within(gemini).getByText(/hit your weekly limit/)).toBeInTheDocument()
  const other = screen.getByRole('region', { name: 'Claude and GPT models' })
  expect(other.querySelectorAll('.quota-card')).toHaveLength(2)
  expect(other.querySelector('.quota-card.single')).toBeNull()
  expect(within(other).getAllByText('Not started yet')).toHaveLength(2)
  expect(within(other).getByText('5 hours')).toBeInTheDocument()
  expect(other).toHaveTextContent('Claude Sonnet 4.6, Claude Opus 4.6, GPT-OSS 120B')
})

test('asks agy on open when missing and awaits refreshQuota before reloading stats', async () => {
  const api = fakeApi()
  let resolveRefresh!: (r: AgyCliResult) => void
  const host = hostWith()
  host.refreshQuota = vi.fn(
    () =>
      new Promise<AgyCliResult>((resolve) => {
        resolveRefresh = resolve
      })
  )
  render(<UsageSection api={api} host={host} />)
  expect(screen.getByText('Refreshing account quota…')).toBeInTheDocument()
  expect(host.refreshQuota).toHaveBeenCalledWith(false)
  expect(api.usageLog).toHaveBeenCalledTimes(1)
  expect(api.usageSnapshots).toHaveBeenCalledTimes(1)

  await act(async () => {
    resolveRefresh(okUsage)
    await Promise.resolve()
  })
  expect(api.usageLog).toHaveBeenCalledTimes(2)
  expect(api.usageSnapshots).toHaveBeenCalledTimes(2)
})

test('Refresh awaits refreshQuota(true) before reloading usageLog and usageSnapshots', async () => {
  vi.useFakeTimers({ now: Date.parse('2026-11-27T08:00:00Z'), toFake: ['Date'] })
  const api = fakeApi()
  const host = hostWith({ usage: { ...okUsage, fetchedAt: Date.now() - 10_000 } })
  render(<UsageSection api={api} host={host} />)
  // Fresh (< 60 s) on mount: no redundant refreshQuota call.
  expect(host.refreshQuota).not.toHaveBeenCalled()
  await screen.findByText('No turns recorded yet')
  expect(api.usageLog).toHaveBeenCalledTimes(1)
  expect(api.usageSnapshots).toHaveBeenCalledTimes(1)

  let release!: (r: AgyCliResult) => void
  host.refreshQuota.mockImplementationOnce(
    () =>
      new Promise<AgyCliResult>((resolve) => {
        release = resolve
      })
  )
  await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  expect(host.refreshQuota).toHaveBeenCalledWith(true)
  // Must NOT reload log/snapshots before refreshQuota resolves!
  expect(api.usageLog).toHaveBeenCalledTimes(1)
  expect(api.usageSnapshots).toHaveBeenCalledTimes(1)

  await act(async () => {
    release(okUsage)
    await Promise.resolve()
  })
  expect(api.usageLog).toHaveBeenCalledTimes(2)
  expect(api.usageSnapshots).toHaveBeenCalledTimes(2)
})

test('refreshes every 5 minutes while open and reloads snapshots after completion', async () => {
  vi.useFakeTimers({ now: Date.parse('2026-11-27T08:00:00Z') })
  const api = fakeApi()
  const host = hostWith({ usage: { ...okUsage, fetchedAt: Date.now() } })
  const { unmount } = render(<UsageSection api={api} host={host} />)
  expect(host.refreshQuota).not.toHaveBeenCalled()
  expect(api.usageSnapshots).toHaveBeenCalledTimes(1)

  await act(async () => {
    vi.advanceTimersByTime(5 * 60_000)
    await Promise.resolve()
  })
  expect(host.refreshQuota).toHaveBeenCalledTimes(1)
  expect(host.refreshQuota).toHaveBeenLastCalledWith(true)
  expect(api.usageSnapshots).toHaveBeenCalledTimes(2)

  unmount()
  await act(async () => {
    vi.advanceTimersByTime(5 * 60_000)
    await Promise.resolve()
  })
  expect(host.refreshQuota).toHaveBeenCalledTimes(1)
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

const DAY = 86_400_000
const NOW = new Date(2026, 10, 27, 12).getTime()
const entry = (daysAgo: number, extra: Partial<UsageEntry> = {}): UsageEntry => ({
  at: NOW - daysAgo * DAY,
  sessionId: 's',
  model: 'Gemini 3.8 Flash',
  durationMs: 1000,
  stopReason: 'end_turn',
  toolCalls: 0,
  quotaError: false,
  ...extra
})
const snap = (at: number, g: string, w: string, remaining: number) => ({
  at,
  buckets: [{ group: g, window: w, remaining }]
})

test('opening loads the whole log once and the 7-day snapshots when quota is fresh', async () => {
  vi.useFakeTimers({ now: Date.parse('2026-11-27T08:00:00Z'), toFake: ['Date'] })
  const api = fakeApi()
  render(<UsageSection api={api} host={hostWith({ usage: okUsage })} />)
  await screen.findByText('No turns recorded yet')
  expect(api.usageLog).toHaveBeenCalledWith(365)
  expect(api.usageSnapshots).toHaveBeenCalledWith(7)
  await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  expect(api.usageLog).toHaveBeenCalledTimes(2)
  expect(api.usageSnapshots).toHaveBeenCalledTimes(2)
})

test('daily bars mark quota-error days in red', async () => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  const api = fakeApi()
  api.usageLog.mockResolvedValue([entry(1), entry(1), entry(0, { quotaError: true })])
  render(<UsageSection api={api} host={hostWith({ usage: okUsage })} />)
  const bars = await screen.findByRole('img', { name: 'Daily turns, last 28 days' })
  expect(bars.querySelectorAll('rect')).toHaveLength(28)
  expect(bars.querySelectorAll('rect.error')).toHaveLength(1)
  expect(within(bars).getByText('2026-11-26 · 2 turns')).toBeInTheDocument()
  expect(within(bars).getByText('2026-11-27 · 1 turns')).toBeInTheDocument()
})

test('no turns recorded yet', async () => {
  render(<UsageSection api={fakeApi()} host={hostWith({ usage: okUsage })} />)
  expect(await screen.findByText('No turns recorded yet')).toBeInTheDocument()
})

test('trend shows "collecting" with fewer than 2 snapshots, a chart otherwise', async () => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  const api = fakeApi()
  api.usageSnapshots.mockResolvedValue([
    snap(NOW - 2 * DAY, 'Gemini Models', 'weekly', 0.9),
    snap(NOW - DAY, 'Gemini Models', 'weekly', 0.5),
    snap(NOW - DAY, 'Claude and GPT models', 'weekly', 1)
  ])
  render(<UsageSection api={api} host={hostWith({ usage: okUsage })} />)
  const chart = await screen.findByRole('img', { name: 'Gemini Models' })
  expect(chart.querySelectorAll('path.trend-line')).toHaveLength(1)
  const other = screen.getByRole('region', { name: 'Trend: Claude and GPT models' })
  expect(within(other).getByText('Collecting data')).toBeInTheDocument()
  expect(within(other).queryByRole('img')).toBeNull()
})

test('by-model shares cover the last 7 days', async () => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  const api = fakeApi()
  api.usageLog.mockResolvedValue([
    entry(1, { model: 'Claude Sonnet 4.6 (Thinking)' }),
    entry(2, { model: 'Claude Sonnet 4.6 (Thinking)' }),
    entry(3),
    entry(20, { model: 'Old Model' }),
    entry(21, { model: 'Old Model' })
  ])
  render(<UsageSection api={api} host={hostWith({ usage: okUsage })} />)
  const models = await screen.findByRole('region', { name: 'By model' })
  expect(within(models).getByText('Claude Sonnet 4.6 (Thinking)')).toBeInTheDocument()
  expect(models).toHaveTextContent('67%')
  expect(models).toHaveTextContent('33%')
  expect(within(models).queryByText('Old Model')).toBeNull()
})

test('stats still render when /usage fails', async () => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  const api = fakeApi()
  api.usageLog.mockResolvedValue([entry(1)])
  const cli: HostState['cli'] = {
    usage: { ok: false, command: 'usage', reason: 'logged-out', text: '', fetchedAt: 1 }
  }
  render(<UsageSection api={api} host={hostWith(cli)} />)
  expect(screen.getByText(/not logged in/i)).toBeInTheDocument()
  expect(await screen.findByRole('img', { name: 'Daily turns, last 28 days' })).toBeInTheDocument()
  expect(screen.getByRole('region', { name: 'By model' })).toBeInTheDocument()
})

test('DailyBars scales heights to the busiest day', () => {
  const days = [
    { day: '2026-11-25', turns: 4, quotaError: false },
    { day: '2026-11-26', turns: 2, quotaError: true },
    { day: '2026-11-27', turns: 0, quotaError: false }
  ]
  const { container } = render(<DailyBars days={days} />)
  const h = [...container.querySelectorAll('rect')].map((r) => Number(r.getAttribute('height')))
  expect(h[1]).toBeCloseTo(h[0] / 2)
  expect(h[2]).toBe(0)
  expect(container.querySelector('rect.error')).not.toBeNull()
})

test('TrendChart draws a line and a gradient fill per series, with a legend', () => {
  const series = [
    {
      label: 'Weekly',
      points: [
        { at: 0, remaining: 1 },
        { at: 50, remaining: 0.5 },
        { at: 100, remaining: 0.25 }
      ]
    },
    {
      label: '5 hours',
      points: [
        { at: 0, remaining: 1 },
        { at: 100, remaining: 0 }
      ]
    }
  ]
  const { container } = render(<TrendChart series={series} from={0} to={100} />)
  expect(container.querySelectorAll('path.trend-line')).toHaveLength(2)
  expect(container.querySelectorAll('path.trend-fill')).toHaveLength(2)
  expect(container.querySelectorAll('linearGradient')).toHaveLength(2)
  const legend = container.querySelector('.trend-legend')!
  expect(legend).toHaveTextContent('Weekly')
  expect(legend).toHaveTextContent('5 hours')
})

test('a slow earlier load cannot overwrite a newer one', async () => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  const api = fakeApi()
  let resolveFirst!: (e: UsageEntry[]) => void
  api.usageLog
    .mockImplementationOnce(() => new Promise<UsageEntry[]>((r) => (resolveFirst = r)))
    .mockResolvedValueOnce([entry(1, { model: 'Newer Model' })])
  render(<UsageSection api={api} host={hostWith({ usage: { ...okUsage, fetchedAt: NOW } })} />)
  await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  const models = await screen.findByRole('region', { name: 'By model' })
  expect(within(models).getByText('Newer Model')).toBeInTheDocument()
  await act(async () => resolveFirst([entry(1, { model: 'Older Model' })]))
  expect(screen.getByRole('region', { name: 'By model' })).toHaveTextContent('Newer Model')
  expect(screen.queryByText('Older Model')).toBeNull()
})

test('shows inline error feedback bound to quotaRefresh and retains cached quota cards', async () => {
  const fetchedAt = new Date(2026, 10, 27, 9, 5).getTime()
  vi.useFakeTimers({ now: fetchedAt, toFake: ['Date'] })
  const api = fakeApi()
  const cachedHost: HostState = {
    ...hostWith({ usage: { ...okUsage, fetchedAt } }),
    quotaRefresh: { state: 'error' }
  }
  const { rerender } = render(<UsageSection api={api} host={cachedHost} />)
  expect(screen.getByText('Refresh failed. Retained cached quota from 09:05')).toBeInTheDocument()
  // Cached quota cards remain rendered below the error bar.
  expect(screen.getByRole('region', { name: 'Gemini Models' })).toBeInTheDocument()

  let release!: (r: AgyCliResult) => void
  cachedHost.refreshQuota = vi.fn(
    () =>
      new Promise<AgyCliResult>((resolve) => {
        release = resolve
      })
  )
  rerender(<UsageSection api={api} host={{ ...cachedHost }} />)
  const callsBefore = api.usageSnapshots.mock.calls.length
  await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
  expect(cachedHost.refreshQuota).toHaveBeenCalledWith(true)
  expect(api.usageSnapshots).toHaveBeenCalledTimes(callsBefore)
  await act(async () => {
    release(okUsage)
    await Promise.resolve()
  })
  expect(api.usageSnapshots).toHaveBeenCalledTimes(callsBefore + 1)

  const uncachedHost: HostState = {
    ...hostWith({}),
    quotaRefresh: { state: 'error' }
  }
  rerender(<UsageSection api={api} host={uncachedHost} />)
  expect(screen.getByText('Refresh failed. No cached quota available yet.')).toBeInTheDocument()
})

test('shows synced and refreshing status bars and skips loadStats after unmount', async () => {
  const fetchedAt = new Date(2026, 10, 27, 9, 5).getTime()
  vi.useFakeTimers({ now: fetchedAt, toFake: ['Date'] })
  const api = fakeApi()
  const { rerender, unmount } = render(
    <UsageSection api={api} host={hostWith({ usage: { ...okUsage, fetchedAt } })} />
  )
  expect(screen.getByText('Quota synced · 09:05')).toBeInTheDocument()

  rerender(
    <UsageSection
      api={api}
      host={{
        ...hostWith({ usage: { ...okUsage, fetchedAt } }),
        quotaRefresh: { state: 'refreshing' }
      }}
    />
  )
  expect(screen.getByText('Cached quota · 09:05, updating in background…')).toBeInTheDocument()

  rerender(
    <UsageSection api={api} host={{ ...hostWith({}), quotaRefresh: { state: 'refreshing' } }} />
  )
  expect(screen.getAllByText('Refreshing account quota…')).toHaveLength(1)

  let resolveLate!: (r: AgyCliResult) => void
  const lateHost = hostWith({ usage: { ...okUsage, fetchedAt } })
  lateHost.refreshQuota = vi.fn(
    () =>
      new Promise<AgyCliResult>((resolve) => {
        resolveLate = resolve
      })
  )
  rerender(<UsageSection api={api} host={lateHost} />)
  const callsBefore = api.usageLog.mock.calls.length
  await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  unmount()
  await act(async () => {
    resolveLate(okUsage)
    await Promise.resolve()
  })
  expect(api.usageLog).toHaveBeenCalledTimes(callsBefore)
  expect(api.usageSnapshots).toHaveBeenCalledTimes(callsBefore)
})
