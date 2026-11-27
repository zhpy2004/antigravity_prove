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
const OPTIONS = fx('session-new.json').configOptions
const withModel = (v: SessionView, model: string): SessionView => ({
  ...v,
  configOptions: v.configOptions.map((o) => (o.id === 'model' ? { ...o, currentValue: model } : o))
})

test('a model with quota left shows its remaining share in the composer bar', () => {
  render(
    <Composer
      view={withModel(turn1View(), 'claude-sonnet-4-6')}
      sessionId="s1"
      api={fakeApi()}
      queue={[]}
      usage={usage}
    />
  )
  const bar = screen.getByTestId('composer-controls')
  expect(within(bar).getByLabelText(/Quota left/)).toHaveTextContent('100%')
  expect(screen.queryByRole('status', { name: 'Quota used up' })).toBeNull()
})

test('at 0% the hint turns red and a banner offers the models that still have quota', async () => {
  const api = fakeApi()
  render(<Composer view={turn1View()} sessionId="s1" api={api} queue={[]} usage={usage} />)
  const hint = within(screen.getByTestId('composer-controls')).getByLabelText(/Quota left/)
  expect(hint).toHaveTextContent('0%')
  expect(hint).toHaveClass('empty')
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

test('in Chinese', () => {
  render(
    <I18nProvider initial="zh">
      <Composer view={turn1View()} sessionId="s1" api={fakeApi()} queue={[]} usage={usage} />
    </I18nProvider>
  )
  expect(screen.getByRole('status', { name: '额度已用完' })).toHaveTextContent(
    '这个模型的额度已用完，6 天 2 小时后重置。'
  )
})

test('unknown model shows no quota hint', () => {
  const v = turn1View()
  const odd: SessionView = {
    ...v,
    configOptions: v.configOptions.map((o) =>
      o.id === 'model'
        ? { ...o, currentValue: 'x', options: [{ value: 'x', name: 'Unknown Model' }] }
        : o
    )
  }
  render(<Composer view={odd} sessionId="s1" api={fakeApi()} queue={[]} usage={usage} />)
  expect(screen.queryByLabelText(/Quota left/)).toBeNull()
  expect(screen.queryByRole('status', { name: 'Quota used up' })).toBeNull()
  expect(screen.getByText('Antigravity Starter Quota')).toBeInTheDocument()
})

test('no /usage result yet: the plan name stays, no banner', () => {
  render(<Composer view={turn1View()} sessionId="s1" api={fakeApi()} queue={[]} />)
  expect(screen.queryByLabelText(/Quota left/)).toBeNull()
  expect(screen.getByText('Antigravity Starter Quota')).toBeInTheDocument()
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
