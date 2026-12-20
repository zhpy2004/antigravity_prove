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

test('welcome follows the option list agy returns: a thinking level the new model lacks is not sent', async () => {
  const api = fakeApi()
  const calls: string[] = []
  api.newSession.mockResolvedValue({ sessionId: 'n1', configOptions: OPTIONS })
  api.setConfig.mockImplementation(async (_id: string, k: string, v: string) => {
    calls.push(`set ${k}=${v}`)
    // like agy after switching to Claude: only "high" is offered
    return OPTIONS.map((o: { id: string; options: { value: string }[] }) =>
      o.id === 'model'
        ? { ...o, currentValue: v }
        : o.id === 'thought_level'
          ? { ...o, currentValue: 'high', options: o.options.filter((x) => x.value === 'high') }
          : o
    )
  })
  api.send.mockImplementation(async (_id: string, t: string) => {
    calls.push(`send ${t}`)
    return 'sent'
  })
  localStorage.setItem('welcome.lastFolder', 'C:\\proj')
  const onCreated = vi.fn()
  render(
    <Welcome
      api={api}
      onCreated={onCreated}
      configOptions={OPTIONS}
      defaults={{ model: 'claude-sonnet-4-6', thought_level: 'low' }}
      onDefaultsChange={vi.fn()}
    />
  )
  await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), 'go{Enter}')
  await waitFor(() => expect(calls).toContain('send go'))
  expect(calls).toEqual(['set model=claude-sonnet-4-6', 'send go'])
  const [init] = onCreated.mock.calls[0]
  expect(
    init.configOptions.find((o: { id: string }) => o.id === 'thought_level').currentValue
  ).toBe('high')
})

test('picking a model on the welcome screen saves it as the new-session default', async () => {
  const api = fakeApi()
  const onDefaultsChange = vi.fn()
  render(
    <Welcome
      api={api}
      onCreated={vi.fn()}
      configOptions={OPTIONS}
      defaults={{ mode: 'plan' }}
      onDefaultsChange={onDefaultsChange}
    />
  )
  expect(screen.getByRole('button', { name: /^Permission mode/ })).toHaveTextContent('Plan')
  await userEvent.click(screen.getByRole('button', { name: /^Model/ }))
  await userEvent.click(screen.getByRole('menuitemradio', { name: /Gemini 3\.8 Flash/ }))
  expect(onDefaultsChange).toHaveBeenCalledWith({ mode: 'plan', model: 'gemini-3.8-flash' })
})

test('without known options the welcome shows no mode/model pills', () => {
  render(<Welcome api={fakeApi()} onCreated={vi.fn()} />)
  expect(screen.queryByRole('button', { name: /^Model/ })).toBeNull()
})

test('a retired saved default model falls back to the live currentValue on Welcome', () => {
  const withSecondDefault = OPTIONS.map(
    (o: { id: string; options: { value: string; name: string }[] }) =>
      o.id === 'model' ? { ...o, currentValue: o.options[1].value } : o
  )
  const modelOption = withSecondDefault.find((o: { id: string }) => o.id === 'model')
  const liveDefault = modelOption.options[1]
  render(
    <Welcome
      api={fakeApi()}
      onCreated={vi.fn()}
      configOptions={withSecondDefault}
      defaults={{ model: 'retired-model' }}
    />
  )
  expect(screen.getByRole('button', { name: /^Model/ })).toHaveTextContent(liveDefault.name)
})

/** A promise to resolve by hand, for holding agy's session/new open. */
function held<T>(): { promise: Promise<T>; resolve(v: T): void; reject(e: Error): void } {
  let resolve!: (v: T) => void
  let reject!: (e: Error) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

test('sending shows the message and the start-up steps at once, before agy has made the session', async () => {
  const api = fakeApi()
  const made = held<{ sessionId: string; configOptions: typeof OPTIONS }>()
  api.newSession.mockReturnValue(made.promise)
  localStorage.setItem('welcome.lastFolder', 'C:\\proj')
  const onCreated = vi.fn()
  render(<Welcome api={api} onCreated={onCreated} configOptions={OPTIONS} />)
  await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), 'read the parser{Enter}')

  const launch = await screen.findByRole('log', { name: 'Starting the session' })
  expect(launch.querySelector('.msg.user')).toHaveTextContent('read the parser')
  expect(screen.getByRole('status')).toHaveTextContent('Starting the session…')
  expect(screen.queryByRole('heading', { name: /Welcome|What/ })).toBeNull()
  // the box is free for the next message; it cannot be sent yet
  const box = screen.getByRole('textbox', { name: 'Message' })
  expect(box).toHaveValue('')
  expect(box).toBeEnabled()
  expect(onCreated).not.toHaveBeenCalled()

  // what is typed meanwhile becomes the new session's draft
  await userEvent.type(box, 'and then the tests{Enter}')
  expect(api.newSession).toHaveBeenCalledTimes(1)
  made.resolve({ sessionId: 'n1', configOptions: OPTIONS })
  await waitFor(() => expect(onCreated).toHaveBeenCalled())
  expect(localStorage.getItem('draft.n1')).toBe('and then the tests')
  await waitFor(() => expect(api.send).toHaveBeenCalledWith('n1', 'read the parser'))
})

test('when the session cannot start, the welcome comes back with the draft and the reason', async () => {
  const api = fakeApi()
  const made = held<{ sessionId: string; configOptions: typeof OPTIONS }>()
  api.newSession.mockReturnValue(made.promise)
  localStorage.setItem('welcome.lastFolder', 'C:\\proj')
  render(<Welcome api={api} onCreated={vi.fn()} configOptions={OPTIONS} />)
  await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), 'read the parser{Enter}')
  await screen.findByRole('log', { name: 'Starting the session' })
  made.reject(new Error('agy is not signed in'))
  expect(await screen.findByRole('alert')).toHaveTextContent('agy is not signed in')
  expect(screen.queryByRole('log', { name: 'Starting the session' })).toBeNull()
  expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('read the parser')
})

test('welcome hides More options when no unknown dimensions exist', () => {
  render(<Welcome api={fakeApi()} onCreated={vi.fn()} configOptions={OPTIONS} />)
  expect(screen.queryByRole('button', { name: /^More options/ })).toBeNull()
})

test('welcome groups unknown dimensions in More options, saves defaults, and applies all configs in deterministic order', async () => {
  const api = fakeApi()
  const calls: string[] = []
  const extendedOptions = [
    ...OPTIONS.map((o: { id: string; options: { value: string; name: string }[] }) =>
      o.id === 'thought_level'
        ? {
            ...o,
            options: [{ value: 'none', name: 'none' }, ...o.options, { value: 'max', name: 'max' }]
          }
        : o
    ),
    {
      id: 'speed',
      name: 'speed',
      currentValue: 'standard',
      options: [
        { value: 'standard', name: 'standard' },
        { value: 'fast', name: 'fast' }
      ]
    },
    {
      id: 'reasoning_budget',
      name: 'reasoning_budget',
      currentValue: 'auto',
      options: [
        { value: 'auto', name: 'auto' },
        { value: '16k', name: '16k' }
      ]
    }
  ]
  api.newSession.mockImplementation(async () => {
    calls.push('new')
    return { sessionId: 'n-extra', configOptions: extendedOptions }
  })
  api.setConfig.mockImplementation(async (_id: string, k: string, v: string) => {
    calls.push(`set ${k}=${v}`)
  })
  api.send.mockImplementation(async (_id: string, t: string) => {
    calls.push(`send ${t}`)
    return 'sent'
  })
  localStorage.setItem('welcome.lastFolder', 'C:\\proj')
  const onDefaultsChange = vi.fn()
  const defaults = {
    speed: 'fast',
    mode: 'plan',
    removed_dim: 'gone',
    reasoning_budget: '16k',
    thought_level: 'max',
    model: 'gemini-3.8-flash'
  }
  const { rerender } = render(
    <Welcome
      api={api}
      onCreated={vi.fn()}
      configOptions={extendedOptions}
      defaults={defaults}
      onDefaultsChange={onDefaultsChange}
    />
  )

  const moreBtn = screen.getByRole('button', { name: /^More options/ })
  expect(moreBtn).not.toHaveTextContent(/\d/)
  expect(moreBtn).not.toHaveAttribute('data-tone', 'has-extra')
  expect(screen.getByRole('button', { name: /^Model/ })).toHaveTextContent('max')

  // Selecting an unknown option persists it via onDefaultsChange.
  await userEvent.click(moreBtn)
  await userEvent.click(screen.getByRole('menuitemradio', { name: /^standard/ }))
  expect(onDefaultsChange).toHaveBeenCalledWith({ ...defaults, speed: 'standard' })

  // Rerender with updated defaults still including reasoning_budget=16k and speed=fast to verify start order.
  rerender(
    <Welcome
      api={api}
      onCreated={vi.fn()}
      configOptions={extendedOptions}
      defaults={defaults}
      onDefaultsChange={onDefaultsChange}
    />
  )
  await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), 'go{Enter}')
  await waitFor(() => expect(calls).toContain('send go'))
  expect(calls).toEqual([
    'new',
    'set model=gemini-3.8-flash',
    'set thought_level=max',
    'set mode=plan',
    'set reasoning_budget=16k',
    'set speed=fast',
    'send go'
  ])
})
