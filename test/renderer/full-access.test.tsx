import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Composer } from '../../src/renderer/src/components/Composer'
import type { SessionView } from '../../src/shared/types'
import { fakeApi, turn1View } from './helpers'

/** What main sends: agy's list plus the host-side full-access option. */
function withFullAccessOption(v: SessionView, on = false): SessionView {
  return {
    ...v,
    configOptions: v.configOptions.map((o) =>
      o.id === 'mode'
        ? {
            ...o,
            currentValue: on ? 'full-access' : o.currentValue,
            options: [...o.options, { value: 'full-access', name: 'Full access' }]
          }
        : o
    )
  }
}

const openModeMenu = async (): Promise<void> => {
  await userEvent.click(screen.getByRole('button', { name: /^Permission mode/ }))
}

beforeEach(() => localStorage.clear())

test('picking full access asks first; confirming sets it', async () => {
  const api = fakeApi()
  render(<Composer view={withFullAccessOption(turn1View())} sessionId="s1" api={api} queue={[]} />)
  await openModeMenu()
  await userEvent.click(screen.getByRole('menuitemradio', { name: /^Full access/ }))
  expect(api.setConfig).not.toHaveBeenCalled()
  const dialog = screen.getByRole('dialog', { name: 'Turn on full access?' })
  await userEvent.click(within(dialog).getByRole('button', { name: 'Turn on' }))
  expect(api.setConfig).toHaveBeenCalledWith('s1', 'mode', 'full-access')
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('cancel and Esc leave the mode alone, with the focus on Cancel', async () => {
  const api = fakeApi()
  render(<Composer view={withFullAccessOption(turn1View())} sessionId="s1" api={api} queue={[]} />)
  await openModeMenu()
  await userEvent.click(screen.getByRole('menuitemradio', { name: /^Full access/ }))
  expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
  await userEvent.keyboard('{Escape}')
  expect(screen.queryByRole('dialog')).toBeNull()
  await openModeMenu()
  await userEvent.click(screen.getByRole('menuitemradio', { name: /^Full access/ }))
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(api.setConfig).not.toHaveBeenCalled()
})

test("'don't ask again' skips the dialog next time", async () => {
  const api = fakeApi()
  render(<Composer view={withFullAccessOption(turn1View())} sessionId="s1" api={api} queue={[]} />)
  await openModeMenu()
  await userEvent.click(screen.getByRole('menuitemradio', { name: /^Full access/ }))
  await userEvent.click(screen.getByRole('checkbox', { name: "Don't ask again" }))
  await userEvent.click(screen.getByRole('button', { name: 'Turn on' }))
  await openModeMenu()
  await userEvent.click(screen.getByRole('menuitemradio', { name: /^Full access/ }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(api.setConfig).toHaveBeenCalledTimes(2)
})

test('other modes never ask', async () => {
  const api = fakeApi()
  render(<Composer view={withFullAccessOption(turn1View())} sessionId="s1" api={api} queue={[]} />)
  await openModeMenu()
  await userEvent.click(screen.getByRole('menuitemradio', { name: /^Plan/ }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(api.setConfig).toHaveBeenCalledWith('s1', 'mode', 'plan')
})

test('while on, the pill is marked and the option is drawn as dangerous', async () => {
  render(
    <Composer
      view={withFullAccessOption(turn1View(), true)}
      sessionId="s1"
      api={fakeApi()}
      queue={[]}
    />
  )
  const pill = screen.getByRole('button', { name: /^Permission mode/ })
  expect(pill).toHaveAttribute('data-tone', 'full-access')
  expect(pill).toHaveTextContent('Full access')
  await openModeMenu()
  const item = screen.getByRole('menuitemradio', { name: /^Full access/ })
  expect(item).toHaveClass('danger')
  expect(item).toHaveAttribute('aria-checked', 'true')
})
