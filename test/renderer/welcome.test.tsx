import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Welcome } from '../../src/renderer/src/components/Welcome'
import { fakeApi, fx } from './helpers'

const OPTIONS = fx('session-new.json').configOptions

test('welcome offers mode and model before the session exists, and applies them before the first message', async () => {
  const api = fakeApi()
  const calls: string[] = []
  api.newSession.mockImplementation(async () => {
    calls.push('new')
    return { sessionId: 'n1', configOptions: OPTIONS }
  })
  api.setConfig.mockImplementation(async (_id: string, k: string, v: string) => {
    calls.push(`set ${k}=${v}`)
  })
  api.send.mockImplementation(async (_id: string, t: string) => {
    calls.push(`send ${t}`)
    return 'sent'
  })
  localStorage.setItem('welcome.lastFolder', 'C:\\proj')
  const onCreated = vi.fn()
  render(<Welcome api={api} onCreated={onCreated} configOptions={OPTIONS} />)

  await userEvent.click(screen.getByRole('button', { name: /^Model/ }))
  await userEvent.click(screen.getByRole('menuitemradio', { name: /Gemini 3\.8 Flash/ }))
  await userEvent.click(screen.getByRole('button', { name: /^Model/ }))
  await userEvent.click(screen.getByRole('menuitemradio', { name: /^Low/ }))
  expect(screen.getByRole('button', { name: /^Model/ })).toHaveTextContent('Gemini 3.8 Flash')

  await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), 'go{Enter}')
  await waitFor(() => expect(calls).toContain('send go'))
  // mode stays at its current value, so it is not re-sent
  expect(calls).toEqual(['new', 'set model=gemini-3.8-flash', 'set thought_level=low', 'send go'])
  const [init] = onCreated.mock.calls[0]
  expect(init.configOptions.find((o: { id: string }) => o.id === 'model').currentValue).toBe(
    'gemini-3.8-flash'
  )
})

test('the chosen model is remembered for the next new session', async () => {
  const api = fakeApi()
  api.newSession.mockResolvedValue({ sessionId: 'n1', configOptions: OPTIONS })
  const { unmount } = render(<Welcome api={api} onCreated={vi.fn()} configOptions={OPTIONS} />)
  await userEvent.click(screen.getByRole('button', { name: /^Model/ }))
  await userEvent.click(screen.getByRole('menuitemradio', { name: /Gemini 3\.8 Flash/ }))
  unmount()
  render(<Welcome api={api} onCreated={vi.fn()} configOptions={OPTIONS} />)
  expect(screen.getByRole('button', { name: /^Model/ })).toHaveTextContent('Gemini 3.8 Flash')
})

test('without known options the welcome shows no mode/model pills', () => {
  render(<Welcome api={fakeApi()} onCreated={vi.fn()} />)
  expect(screen.queryByRole('button', { name: /^Model/ })).toBeNull()
})
