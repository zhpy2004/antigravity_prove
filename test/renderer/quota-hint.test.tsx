import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Composer } from '../../src/renderer/src/components/Composer'
import { Welcome } from '../../src/renderer/src/components/Welcome'
import { I18nProvider } from '../../src/renderer/src/I18nProvider'
import type { AgyCliResult } from '../../src/shared/agy-cli-data'
import type { SessionView } from '../../src/shared/types'
import { fakeApi, fx, turn1View } from './helpers'

const USAGE = fx('agy-cli/usage.json')
const usage: AgyCliResult = {
  ok: true,
  command: 'usage',
  data: USAGE.command.data,
  text: USAGE.response,
  fetchedAt: Date.parse('2026-11-27T08:00:00Z')
}
/** The Claude group with its 5h window at 30% left and its weekly window at 80% left. */
const partial: AgyCliResult = {
  ...usage,
  data: {
    ...USAGE.command.data,
    groups: USAGE.command.data.groups.map(
      (g: { name: string; buckets: { window: string; remaining_fraction: number }[] }) =>
        g.name.startsWith('Claude')
          ? {
              ...g,
              buckets: g.buckets.map((b) => ({
                ...b,
                remaining_fraction: b.window === '5h' ? 0.3 : 0.8
              }))
            }
          : g
    )
  }
}
const OPTIONS = fx('session-new.json').configOptions
const withModel = (v: SessionView, model: string): SessionView => ({
  ...v,
  configOptions: v.configOptions.map((o) => (o.id === 'model' ? { ...o, currentValue: model } : o))
})
const ring = (): HTMLElement =>
  within(screen.getByTestId('composer-controls')).getByRole('button', { name: /used \d+%/ })

test("the ring shows the used share of the current model's tightest window", () => {
  const view = withModel(turn1View(), 'claude-sonnet-4-6')
  const { rerender } = render(
    <Composer view={view} sessionId="s1" api={fakeApi()} queue={[]} usage={usage} />
  )
  expect(ring()).toHaveAccessibleName('Claude and GPT models used 0%')
  expect(ring()).toHaveAttribute('aria-haspopup', 'dialog')
  expect(ring()).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByRole('status', { name: 'Quota used up' })).toBeNull()
  rerender(<Composer view={view} sessionId="s1" api={fakeApi()} queue={[]} usage={partial} />)
  expect(ring()).toHaveAccessibleName('Claude and GPT models used 70%')
})

test('popover lists all groups with the current model group pinned first and badged', async () => {
  const user = userEvent.setup()
  const { unmount } = render(
    <Composer
      view={withModel(turn1View(), 'gemini-3.8-flash')}
      sessionId="s1"
      api={fakeApi()}
      queue={[]}
      usage={usage}
      onOpenUsage={vi.fn()}
    />
  )
  await user.click(ring())
  const dialog = screen.getByRole('dialog', { name: 'Plan usage limits' })
  const cards = [...dialog.querySelectorAll('.quota-group-mini')]
  expect(cards).toHaveLength(2)
  expect(cards[0]).toHaveClass('is-current')
  expect(cards[0]).toHaveTextContent('Gemini Models')
  expect(within(cards[0] as HTMLElement).getByText('Current')).toBeInTheDocument()
  expect(cards[1]).not.toHaveClass('is-current')
  expect(cards[1]).toHaveTextContent('Claude and GPT models')
  expect(within(cards[1] as HTMLElement).queryByText('Current')).toBeNull()

  const geminiItem = within(cards[0] as HTMLElement).getByRole('listitem')
  // not `.empty`: that class is a global centred-and-auto-margin rule
  expect(geminiItem).toHaveClass('used-up')
  expect(geminiItem).not.toHaveClass('empty')
  expect(within(cards[0] as HTMLElement).getByText('Weekly')).toBeInTheDocument()
  expect(within(cards[0] as HTMLElement).queryByText('5 hours')).toBeNull()
  expect(within(cards[0] as HTMLElement).getByText('Used 100%')).toBeInTheDocument()
  expect(within(cards[0] as HTMLElement).getByText('Resets in 6d 2h')).toBeInTheDocument()
  unmount()

  render(
    <Composer
      view={withModel(turn1View(), 'claude-sonnet-4-6')}
      sessionId="s1"
      api={fakeApi()}
      queue={[]}
      usage={usage}
    />
  )
  await user.click(ring())
  const claudeDialog = screen.getByRole('dialog', { name: 'Plan usage limits' })
  const claudeCards = [...claudeDialog.querySelectorAll('.quota-group-mini')]
  expect(claudeCards).toHaveLength(2)
  expect(claudeCards[0]).toHaveClass('is-current')
  expect(claudeCards[0]).toHaveTextContent('Claude and GPT models')
  expect(within(claudeCards[0] as HTMLElement).getByText('Current')).toBeInTheDocument()
  expect(within(claudeCards[0] as HTMLElement).getAllByRole('listitem')).toHaveLength(2)
  expect(within(claudeCards[0] as HTMLElement).getByText('Weekly')).toBeInTheDocument()
  expect(within(claudeCards[0] as HTMLElement).getByText('5 hours')).toBeInTheDocument()
  expect(claudeCards[0].textContent).not.toMatch(/reset/i)
  expect(claudeCards[1]).not.toHaveClass('is-current')
  expect(claudeCards[1]).toHaveTextContent('Gemini Models')
})

test('at 0% the ring is fully red and the banner stays', async () => {
  const api = fakeApi()
  render(<Composer view={turn1View()} sessionId="s1" api={api} queue={[]} usage={usage} />)
  expect(ring()).toHaveAccessibleName('Gemini Models used 100%')
  expect(ring()).toHaveClass('empty')
  const banner = screen.getByRole('status', { name: 'Quota used up' })
  expect(banner).toHaveTextContent("This model's quota is used up; it resets in 6d 2h.")
  expect(
    within(banner)
      .getAllByRole('button')
      .map((b) => b.textContent)
  ).toEqual(['Claude Sonnet 4.6 (Thinking)', 'Claude Opus 4.6 (Thinking)', 'GPT-OSS 120B (Medium)'])
  await userEvent.click(
    within(banner).getByRole('button', { name: 'Claude Sonnet 4.6 (Thinking)' })
  )
  expect(api.setConfig).toHaveBeenCalledWith('s1', 'model', 'claude-sonnet-4-6')
  // never blocks sending
  await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), 'hi')
  expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled()
})

test('the ring is not red while quota is left', () => {
  render(
    <Composer
      view={withModel(turn1View(), 'claude-sonnet-4-6')}
      sessionId="s1"
      api={fakeApi()}
      queue={[]}
      usage={partial}
    />
  )
  expect(ring()).not.toHaveClass('empty')
})

test('unknown model or no /usage yet falls back to the plan name', () => {
  const v = turn1View()
  const odd: SessionView = {
    ...v,
    configOptions: v.configOptions.map((o) =>
      o.id === 'model'
        ? { ...o, currentValue: 'x', options: [{ value: 'x', name: 'Unknown Model' }] }
        : o
    )
  }
  const { unmount } = render(
    <Composer view={odd} sessionId="s1" api={fakeApi()} queue={[]} usage={usage} />
  )
  expect(screen.queryByRole('button', { name: /used \d+%/ })).toBeNull()
  expect(screen.queryByRole('status', { name: 'Quota used up' })).toBeNull()
  expect(screen.getByText('Antigravity Starter Quota')).toBeInTheDocument()
  unmount()

  render(<Composer view={turn1View()} sessionId="s1" api={fakeApi()} queue={[]} />)
  expect(screen.queryByRole('button', { name: /used \d+%/ })).toBeNull()
  expect(screen.queryByRole('status', { name: 'Quota used up' })).toBeNull()
  expect(screen.getByText('Antigravity Starter Quota')).toBeInTheDocument()
})

test('the popover opens with Enter, closes with Esc and returns focus; "View all" calls onOpenUsage', async () => {
  const user = userEvent.setup()
  const onOpenUsage = vi.fn()
  render(
    <Composer
      view={turn1View()}
      sessionId="s1"
      api={fakeApi()}
      queue={[]}
      usage={usage}
      onOpenUsage={onOpenUsage}
    />
  )
  ring().focus()
  await user.keyboard('{Enter}')
  expect(screen.getByRole('dialog')).toBeInTheDocument()
  expect(ring()).toHaveAttribute('aria-expanded', 'true')
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(ring()).toHaveFocus()

  await user.click(ring())
  expect(screen.getByRole('dialog')).toBeInTheDocument()
  await user.click(document.body)
  expect(screen.queryByRole('dialog')).toBeNull()

  await user.click(ring())
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'View all' }))
  expect(onOpenUsage).toHaveBeenCalledTimes(1)
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('in Chinese', async () => {
  render(
    <I18nProvider initial="zh">
      <Composer view={turn1View()} sessionId="s1" api={fakeApi()} queue={[]} usage={usage} />
    </I18nProvider>
  )
  expect(screen.getByRole('status', { name: '额度已用完' })).toHaveTextContent(
    '这个模型的额度已用完，6 天 2 小时后重置。'
  )
  await userEvent.click(screen.getByRole('button', { name: 'Gemini Models 已用 100%' }))
  const dialog = screen.getByRole('dialog', { name: '套餐使用限额' })
  expect(within(dialog).getByText('当前')).toBeInTheDocument()
  expect(within(dialog).getByText(/更新于 \d{2}:\d{2}/)).toBeInTheDocument()
})

test('popover header refresh button and footer reflect shared state, error retry, and low ring warning', async () => {
  const user = userEvent.setup()
  const onRefreshQuota = vi.fn()
  const fetchedAt = new Date(2026, 11, 19, 14, 5).getTime()
  const lowUsage: AgyCliResult = {
    ...usage,
    fetchedAt,
    data: {
      groups: [
        {
          name: 'Gemini Models',
          description: 'Models within this group: Gemini 3.8 Flash',
          buckets: [{ id: 'g-5h', window: '5h', remaining_fraction: 0.15 }]
        }
      ]
    }
  }
  const { rerender } = render(
    <Composer
      view={withModel(turn1View(), 'gemini-3.8-flash')}
      sessionId="s1"
      api={fakeApi()}
      queue={[]}
      usage={lowUsage}
      quotaRefreshState="idle"
      onRefreshQuota={onRefreshQuota}
    />
  )
  expect(ring()).toHaveClass('low')
  expect(ring()).not.toHaveClass('empty')

  await user.click(ring())
  // Auto-refreshes once because fetchedAt is stale relative to Date.now()
  expect(onRefreshQuota).toHaveBeenCalledTimes(1)
  expect(onRefreshQuota).toHaveBeenLastCalledWith(false)

  const dialog = screen.getByRole('dialog', { name: 'Plan usage limits' })
  expect(within(dialog).getByText('Updated 14:05')).toBeInTheDocument()
  await user.click(within(dialog).getByRole('button', { name: 'Refresh account quota' }))
  expect(onRefreshQuota).toHaveBeenCalledTimes(2)
  expect(onRefreshQuota).toHaveBeenLastCalledWith(true)

  rerender(
    <Composer
      view={withModel(turn1View(), 'gemini-3.8-flash')}
      sessionId="s1"
      api={fakeApi()}
      queue={[]}
      usage={lowUsage}
      quotaRefreshState="refreshing"
      onRefreshQuota={onRefreshQuota}
    />
  )
  const busyBtn = within(dialog).getByRole('button', { name: 'Refresh account quota' })
  expect(busyBtn).toBeDisabled()
  expect(busyBtn).toHaveAttribute('aria-busy', 'true')
  expect(busyBtn.querySelector('.spinning')).not.toBeNull()

  // Transitioning to error while popover stays open must NOT re-trigger auto-refresh loop.
  rerender(
    <Composer
      view={withModel(turn1View(), 'gemini-3.8-flash')}
      sessionId="s1"
      api={fakeApi()}
      queue={[]}
      usage={lowUsage}
      quotaRefreshState="error"
      onRefreshQuota={onRefreshQuota}
    />
  )
  expect(onRefreshQuota).toHaveBeenCalledTimes(2)
  expect(
    within(dialog).getByText('Updated 14:05 · Refresh failed, showing cache')
  ).toBeInTheDocument()
  expect(
    within(dialog).getByRole('button', { name: 'Refresh account quota' }).querySelector('.err-dot')
  ).not.toBeNull()
  await user.click(within(dialog).getByRole('button', { name: 'Retry' }))
  expect(onRefreshQuota).toHaveBeenCalledTimes(3)
  expect(onRefreshQuota).toHaveBeenLastCalledWith(true)
})

test('popover auto-refreshes only when stale (>= 60 s) and idle', async () => {
  const user = userEvent.setup()
  const onRefreshQuota = vi.fn()
  const now = Date.now()
  const freshUsage: AgyCliResult = { ...usage, fetchedAt: now - 30_000 }
  const { rerender } = render(
    <Composer
      view={turn1View()}
      sessionId="s1"
      api={fakeApi()}
      queue={[]}
      usage={freshUsage}
      quotaRefreshState="idle"
      onRefreshQuota={onRefreshQuota}
    />
  )
  await user.click(ring())
  expect(onRefreshQuota).not.toHaveBeenCalled()
  await user.click(ring()) // close

  const staleUsage: AgyCliResult = { ...usage, fetchedAt: now - 60_000 }
  rerender(
    <Composer
      view={turn1View()}
      sessionId="s1"
      api={fakeApi()}
      queue={[]}
      usage={staleUsage}
      quotaRefreshState="refreshing"
      onRefreshQuota={onRefreshQuota}
    />
  )
  await user.click(ring())
  expect(onRefreshQuota).not.toHaveBeenCalled()
  await user.click(ring()) // close

  rerender(
    <Composer
      view={turn1View()}
      sessionId="s1"
      api={fakeApi()}
      queue={[]}
      usage={staleUsage}
      quotaRefreshState="idle"
      onRefreshQuota={onRefreshQuota}
    />
  )
  await user.click(ring())
  expect(onRefreshQuota).toHaveBeenCalledTimes(1)
  expect(onRefreshQuota).toHaveBeenCalledWith(false)
})

test('the welcome screen warns too, and a pick there changes the new-session default', async () => {
  const onDefaultsChange = vi.fn()
  render(
    <Welcome
      api={fakeApi()}
      onCreated={vi.fn()}
      configOptions={OPTIONS}
      defaults={{ model: 'gemini-3.8-flash' }}
      onDefaultsChange={onDefaultsChange}
      usage={usage}
    />
  )
  const banner = screen.getByRole('status', { name: 'Quota used up' })
  await userEvent.click(within(banner).getByRole('button', { name: 'Claude Opus 4.6 (Thinking)' }))
  expect(onDefaultsChange).toHaveBeenCalledWith({ model: 'claude-opus-4-6-thinking' })
})
