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
    <UsageOverview
      api={apiWith([withTokens(1, 10_000), withTokens(2, 2_345)])}
      usage={undefined}
      modelName={undefined}
    />
  )
  expect(await screen.findByText('12.3K')).toBeInTheDocument()
  expect(screen.getByText('tokens in the last 30 days')).toBeInTheDocument()
  unmount()

  render(
    <UsageOverview
      api={apiWith([entry(1), entry(2), entry(3)])}
      usage={undefined}
      modelName={undefined}
    />
  )
  expect(await screen.findByText('turns in the last 30 days')).toBeInTheDocument()
  expect(screen.queryByText('tokens in the last 30 days')).toBeNull()
  expect(screen.queryByText(/tokens recorded since/)).toBeNull()
})

test('the footer shows dashes for figures without a source', async () => {
  render(
    <UsageOverview api={apiWith([entry(1), entry(2)])} usage={undefined} modelName={undefined} />
  )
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
    <UsageOverview
      api={apiWith([withTokens(1, 5000), withTokens(2, 5000)])}
      usage={undefined}
      modelName={undefined}
    />
  )
  await screen.findByText('10K')
  expect(stat('Cache hit rate')).toHaveTextContent('33%')
  expect(stat('Project folders')).toHaveTextContent('1')
  expect(screen.getByText(/tokens recorded since/)).toBeInTheDocument()
})

test('switching the range reloads the log for that many days', async () => {
  const api = apiWith([entry(1)])
  render(<UsageOverview api={api} usage={undefined} modelName={undefined} />)
  await waitFor(() => expect(api.usageLog).toHaveBeenLastCalledWith(30))
  expect(screen.getByRole('button', { name: '30 days' })).toHaveAttribute('aria-pressed', 'true')
  await userEvent.click(screen.getByRole('button', { name: '7 days' }))
  await waitFor(() => expect(api.usageLog).toHaveBeenLastCalledWith(7))
  expect(screen.getByRole('button', { name: '7 days' })).toHaveAttribute('aria-pressed', 'true')
  await userEvent.click(screen.getByRole('button', { name: 'All' }))
  await waitFor(() => expect(api.usageLog).toHaveBeenLastCalledWith(365))
})

test("limits list only the windows agy reports for the selected model's group", async () => {
  const { unmount } = render(
    <UsageOverview api={apiWith([entry(1)])} usage={usage} modelName="Gemini 3.8 Flash" />
  )
  await screen.findByText('turns in the last 30 days')
  const limits = screen.getByRole('region', { name: 'Limits' })
  expect(within(limits).getAllByRole('listitem')).toHaveLength(1)
  expect(within(limits).getByText('Weekly')).toBeInTheDocument()
  expect(within(limits).queryByText('5 hours')).toBeNull()
  unmount()

  // no group for the model: the whole block is gone
  render(<UsageOverview api={apiWith([entry(1)])} usage={usage} modelName="Unknown" />)
  await screen.findByText('turns in the last 30 days')
  expect(screen.queryByRole('region', { name: 'Limits' })).toBeNull()
})

test('switching from Gemini to each Orchestrator keeps both shared quota windows', async () => {
  const api = apiWith([entry(1)])
  const models = [
    'Gemini 4 Neon',
    'Orchestrator (Neon)',
    'Orchestrator (Carbon)',
    'Orchestrator (Argon)'
  ]
  const proUsage = {
    ...usage,
    data: {
      groups: [
        {
          name: 'Gemini Models',
          description: 'Models within this group: ' + models.join(', '),
          buckets: [
            { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.8 },
            { id: 'gemini-5h', window: '5h', remaining_fraction: 0.7 }
          ]
        }
      ]
    }
  }
  const overview = (modelName: string) => (
    <UsageOverview api={api} usage={proUsage} modelName={modelName} />
  )
  const { rerender } = render(overview(models[0]))
  await screen.findByText('turns in the last 30 days')
  for (const model of models) {
    rerender(overview(model))
    const limits = within(screen.getByRole('region', { name: 'Limits' }))
    expect(limits.getByText('Weekly')).toBeInTheDocument()
    expect(limits.getByText('5 hours')).toBeInTheDocument()
  }
})

test('no turns yet shows the empty hint', async () => {
  render(<UsageOverview api={apiWith([])} usage={undefined} modelName={undefined} />)
  expect(await screen.findByText('Stats start after your first message')).toBeInTheDocument()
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
  render(<UsageOverview api={api} usage={undefined} modelName={undefined} />)
  await screen.findByText('turns in the last 30 days')
  let release: (e: UsageEntry[]) => void = () => {}
  api.usageLog.mockReturnValueOnce(new Promise<UsageEntry[]>((r) => (release = r)))
  await userEvent.click(screen.getByRole('button', { name: '7 days' }))
  expect(screen.getByText('turns in the last 30 days')).toBeInTheDocument()
  release([entry(1)])
  expect(await screen.findByText('turns in the last 7 days')).toBeInTheDocument()
})

test('manual refresh control shows synced, refreshing, and failed-retained-cache status with retry', async () => {
  const onRefresh = vi.fn()
  const fetchedAt = new Date(2026, 11, 19, 9, 42).getTime()
  const api = apiWith([entry(1)])
  const { rerender } = render(
    <UsageOverview
      api={api}
      usage={usage}
      modelName="Gemini 3.8 Flash"
      refreshState="idle"
      catalogFetchedAt={fetchedAt}
      onRefresh={onRefresh}
    />
  )

  const refreshBtn = screen.getByRole('button', { name: 'Refresh catalog & quota' })
  expect(refreshBtn).toHaveAttribute('data-state', 'idle')
  expect(screen.getByText(/Runtime Catalog synced · Updated 09:42/)).toBeInTheDocument()
  await userEvent.click(refreshBtn)
  expect(onRefresh).toHaveBeenCalledTimes(1)

  rerender(
    <UsageOverview
      api={api}
      usage={usage}
      modelName="Gemini 3.8 Flash"
      refreshState="refreshing"
      catalogFetchedAt={fetchedAt}
      onRefresh={onRefresh}
    />
  )
  const busyBtn = screen.getByRole('button', { name: 'Refreshing…' })
  expect(busyBtn).toBeDisabled()
  expect(busyBtn).toHaveAttribute('aria-busy', 'true')
  expect(
    screen.getByText('Probing Runtime Catalog and fetching /usage (zero quota)…')
  ).toBeInTheDocument()

  rerender(
    <UsageOverview
      api={api}
      usage={usage}
      modelName="Gemini 3.8 Flash"
      refreshState="error"
      catalogFetchedAt={fetchedAt}
      onRefresh={onRefresh}
    />
  )
  expect(screen.getByRole('button', { name: 'Retry refresh' })).toHaveAttribute(
    'data-state',
    'error'
  )
  expect(
    screen.getByText(
      /Refresh failed \(offline or logged out\)\. Retained cached Runtime Catalog from 09:42/
    )
  ).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
  expect(onRefresh).toHaveBeenCalledTimes(2)
})

test('catalog status bar spans the full usage-overview grid width on desktop layout', () => {
  const layoutCss = readFileSync(resolve('src/renderer/src/design/layout.css'), 'utf8')
  expect(layoutCss).toMatch(
    /\[data-layout='on'\]\s+\.catalog-status-bar\s*\{[^}]*grid-column:\s*1\s*\/\s*-1/s
  )
})
