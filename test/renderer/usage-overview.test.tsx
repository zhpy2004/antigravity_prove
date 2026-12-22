import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { UsageOverview } from '../../src/renderer/src/components/UsageOverview'
import { Heatmap } from '../../src/renderer/src/components/charts'
import type { AgyCliResult } from '../../src/shared/agy-cli-data'
import type { UsageEntry } from '../../src/shared/usage-summary'
import { computeUsageStats } from '../../src/shared/usage-stats'
import { fakeApi, fx } from './helpers'

const USAGE = fx('agy-cli/usage.json')
const usage: AgyCliResult = {
  ok: true,
  command: 'usage',
  data: USAGE.command.data,
  text: USAGE.response,
  fetchedAt: Date.parse('2026-11-27T08:00:00Z')
}
const hour = 3_600_000
const entry = (agoH: number, extra: Partial<UsageEntry> = {}): UsageEntry => ({
  at: Date.now() - agoH * hour,
  sessionId: 's1',
  model: 'Claude Sonnet 4.6 (Thinking)',
  durationMs: 10_000,
  stopReason: 'end_turn',
  toolCalls: 2,
  quotaError: false,
  ...extra
})
const withTokens = (agoH: number, total: number): UsageEntry =>
  entry(agoH, {
    totalTokens: total,
    inputTokens: 1000,
    cachedReadTokens: 500,
    outputTokens: 100,
    cwd: 'C:\\proj'
  })
const stat = (name: string): HTMLElement => screen.getByText(name).parentElement as HTMLElement

function apiWith(entries: UsageEntry[]): ReturnType<typeof fakeApi> {
  const api = fakeApi()
  api.usageLog.mockResolvedValue(entries)
  return api
}

test('shows tokens when the log has them, otherwise turns', async () => {
  const { unmount } = render(
    <UsageOverview api={apiWith([withTokens(1, 10_000), withTokens(2, 2_345)])} usage={undefined} />
  )
  expect(await screen.findByText('12.3K')).toBeInTheDocument()
  expect(screen.getByText('tokens in the last 30 days')).toBeInTheDocument()
  unmount()

  render(<UsageOverview api={apiWith([entry(1), entry(2), entry(3)])} usage={undefined} />)
  expect(await screen.findByText('turns in the last 30 days')).toBeInTheDocument()
  expect(screen.queryByText('tokens in the last 30 days')).toBeNull()
  expect(screen.queryByText(/tokens recorded since/)).toBeNull()
})

test('the footer shows dashes for figures without a source', async () => {
  render(<UsageOverview api={apiWith([entry(1), entry(2)])} usage={undefined} />)
  await screen.findByText('turns in the last 30 days')
  expect(stat('Cache hit rate')).toHaveTextContent('—')
  expect(stat('Tokens/s')).toHaveTextContent('—')
  expect(stat('Project folders')).toHaveTextContent('—')
  expect(stat('Turns')).toHaveTextContent('2')
  expect(stat('Tool calls')).toHaveTextContent('4')
  expect(document.body.textContent).not.toMatch(/NaN|Infinity/)
})

test('the footer and the note report what the log has', async () => {
  render(
    <UsageOverview api={apiWith([withTokens(1, 5000), withTokens(2, 5000)])} usage={undefined} />
  )
  await screen.findByText('10K')
  expect(stat('Cache hit rate')).toHaveTextContent('33%')
  expect(stat('Project folders')).toHaveTextContent('1')
  expect(screen.getByText(/tokens recorded since/)).toBeInTheDocument()
})

test('switching the range reloads the log for that many days', async () => {
  const api = apiWith([entry(1)])
  render(<UsageOverview api={api} usage={undefined} />)
  await waitFor(() => expect(api.usageLog).toHaveBeenLastCalledWith(30))
  expect(screen.getByRole('button', { name: '30 days' })).toHaveAttribute('aria-pressed', 'true')
  await userEvent.click(screen.getByRole('button', { name: '7 days' }))
  await waitFor(() => expect(api.usageLog).toHaveBeenLastCalledWith(7))
  expect(screen.getByRole('button', { name: '7 days' })).toHaveAttribute('aria-pressed', 'true')
  await userEvent.click(screen.getByRole('button', { name: 'All' }))
  await waitFor(() => expect(api.usageLog).toHaveBeenLastCalledWith(365))
})

test('limits render all Account Quota groups returned by agy Core with group headings (data-driven)', async () => {
  const api = apiWith([entry(1)])
  const multiUsage: AgyCliResult = {
    ...usage,
    data: {
      groups: [
        {
          name: 'Gemini Models',
          description: 'Models within this group: Gemini 3.8 Flash, Gemini 4 Neon',
          buckets: [
            { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.8 },
            { id: 'gemini-5h', window: '5h', remaining_fraction: 0.7 }
          ]
        },
        {
          name: 'Claude and GPT models',
          description: 'Models within this group: Claude Sonnet 4.6, GPT-5',
          buckets: [{ id: 'claude-5h', window: '5h', remaining_fraction: 0.15 }]
        },
        {
          name: 'Future Pool X',
          description: 'Models within this group: Future Model 1',
          buckets: [{ id: 'future-weekly', window: 'weekly', remaining_fraction: 0.9 }]
        }
      ]
    }
  }
  render(<UsageOverview api={api} usage={multiUsage} />)
  await screen.findByText('turns in the last 30 days')
  const limits = screen.getByRole('region', { name: 'Limits' })
  expect(within(limits).getByRole('heading', { name: 'Gemini Models' })).toBeInTheDocument()
  expect(within(limits).getByRole('heading', { name: 'Claude and GPT models' })).toBeInTheDocument()
  expect(within(limits).getByRole('heading', { name: 'Future Pool X' })).toBeInTheDocument()
  expect(within(limits).getAllByText('2 models')).toHaveLength(2)
  expect(within(limits).getByText('1 model')).toBeInTheDocument()
  // Low quota (<20% left, >80% used) gets warning state.
  expect(within(limits).getByText('Used 85%').closest('li')).toHaveClass('low')
  expect(within(limits).getAllByRole('listitem')).toHaveLength(4)
})

test('no turns yet keeps the empty hint and still renders multi-group limits when quota exists', async () => {
  const { unmount } = render(<UsageOverview api={apiWith([])} usage={undefined} />)
  expect(await screen.findByText('Stats start after your first message')).toBeInTheDocument()
  expect(screen.queryByRole('region', { name: 'Limits' })).toBeNull()
  expect(document.body.textContent).not.toMatch(/NaN|Infinity/)
  unmount()

  render(<UsageOverview api={apiWith([])} usage={usage} />)
  expect(await screen.findByText('Stats start after your first message')).toBeInTheDocument()
  const limits = screen.getByRole('region', { name: 'Limits' })
  expect(within(limits).getByRole('heading', { name: 'Gemini Models' })).toBeInTheDocument()
  expect(within(limits).getByRole('heading', { name: 'Claude and GPT models' })).toBeInTheDocument()
  expect(stat('Turns')).toHaveTextContent('0')
  expect(stat('Tool calls')).toHaveTextContent('0')
  expect(document.body.textContent).not.toMatch(/NaN|Infinity/)
})

test('heatmap cells carry their day and turn count', () => {
  const now = new Date(2026, 10, 25, 12).getTime()
  const stats = computeUsageStats(
    [
      { ...entry(0), at: now },
      { ...entry(0), at: now }
    ],
    now,
    7
  )
  const { container } = render(<Heatmap heat={stats.heat} label="Activity" />)
  expect(screen.getByRole('img', { name: 'Activity' })).toBeInTheDocument()
  const titles = [...container.querySelectorAll('rect > title')].map((n) => n.textContent)
  expect(titles).toContain('2026-11-25 · 2 turns')
  const rect = [...container.querySelectorAll('rect')].find((r) =>
    r.textContent?.startsWith('2026-11-25')
  )
  expect(rect).toHaveAttribute('data-level', '4')
})

test('the previous figures stay until the new range has loaded', async () => {
  const api = apiWith([entry(1), entry(2)])
  render(<UsageOverview api={api} usage={undefined} />)
  await screen.findByText('turns in the last 30 days')
  let release: (e: UsageEntry[]) => void = () => {}
  api.usageLog.mockReturnValueOnce(new Promise<UsageEntry[]>((r) => (release = r)))
  await userEvent.click(screen.getByRole('button', { name: '7 days' }))
  expect(screen.getByText('turns in the last 30 days')).toBeInTheDocument()
  release([entry(1)])
  expect(await screen.findByText('turns in the last 7 days')).toBeInTheDocument()
})

test('Refresh usage button triggers quota refresh and usageLog reload, and status bar distinguishes all 5 states', async () => {
  const onRefreshQuota = vi.fn()
  const fetchedAt = new Date(2026, 11, 19, 9, 42).getTime()
  const cachedUsage: AgyCliResult = { ...usage, fetchedAt }
  const api = apiWith([entry(1)])
  const { rerender } = render(
    <UsageOverview
      api={api}
      usage={cachedUsage}
      quotaRefreshState="idle"
      onRefreshQuota={onRefreshQuota}
    />
  )
  await waitFor(() => expect(api.usageLog).toHaveBeenCalledTimes(1))

  // 1. Synced with quota timestamp
  const refreshBtn = screen.getByRole('button', { name: 'Refresh usage' })
  expect(refreshBtn).toHaveAttribute('data-state', 'idle')
  expect(screen.getByText('Quota synced · 09:42')).toBeInTheDocument()
  await userEvent.click(refreshBtn)
  expect(onRefreshQuota).toHaveBeenCalledTimes(1)
  await waitFor(() => expect(api.usageLog).toHaveBeenCalledTimes(2))

  // 2. Refreshing with cached quota (cold start / background update)
  rerender(
    <UsageOverview
      api={api}
      usage={cachedUsage}
      quotaRefreshState="refreshing"
      onRefreshQuota={onRefreshQuota}
    />
  )
  const busyBtn = screen.getByRole('button', { name: 'Refreshing…' })
  expect(busyBtn).toBeDisabled()
  expect(busyBtn).toHaveAttribute('aria-busy', 'true')
  expect(screen.getByText('Cached quota · 09:42, updating in background…')).toBeInTheDocument()

  // 3. Refreshing without cached quota
  rerender(
    <UsageOverview
      api={api}
      usage={undefined}
      quotaRefreshState="refreshing"
      onRefreshQuota={onRefreshQuota}
    />
  )
  expect(screen.getByText('Refreshing account quota…')).toBeInTheDocument()

  // 4. Error retaining cached quota (+ Retry reloads quota and usageLog)
  rerender(
    <UsageOverview
      api={api}
      usage={cachedUsage}
      quotaRefreshState="error"
      onRefreshQuota={onRefreshQuota}
    />
  )
  expect(screen.getByRole('button', { name: 'Refresh usage' })).toHaveAttribute(
    'data-state',
    'error'
  )
  expect(screen.getByText('Refresh failed. Retained cached quota from 09:42')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
  expect(onRefreshQuota).toHaveBeenCalledTimes(2)
  await waitFor(() => expect(api.usageLog).toHaveBeenCalledTimes(3))

  // 5. Error without cached quota
  rerender(
    <UsageOverview
      api={api}
      usage={undefined}
      quotaRefreshState="error"
      onRefreshQuota={onRefreshQuota}
    />
  )
  expect(screen.getByText('Refresh failed. No cached quota available yet.')).toBeInTheDocument()
})

test('catalog status bar spans the full usage-overview grid width on desktop layout', () => {
  const layoutCss = readFileSync(resolve('src/renderer/src/design/layout.css'), 'utf8')
  expect(layoutCss).toMatch(
    /\[data-layout='on'\]\s+\.catalog-status-bar\s*\{[^}]*grid-column:\s*1\s*\/\s*-1/s
  )
})
