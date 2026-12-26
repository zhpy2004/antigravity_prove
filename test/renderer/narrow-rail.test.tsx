import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '../../src/renderer/src/App'
import { NARROW_RAIL_MAX } from '../../src/renderer/src/use-narrow'
import { fakeApi } from './helpers'

// A controllable matchMedia: only the (max-width: N) query the hook asks for matters.
function stubWidth(initial: number): (width: number) => void {
  let width = initial
  const listeners = new Set<() => void>()
  vi.stubGlobal('matchMedia', (query: string) => {
    const max = Number(/max-width:\s*([\d.]+)px/.exec(query)?.[1])
    return {
      get matches() {
        return width <= max
      },
      media: query,
      addEventListener: (_: string, cb: () => void) => listeners.add(cb),
      removeEventListener: (_: string, cb: () => void) => listeners.delete(cb)
    }
  })
  return (w) => {
    width = w
    act(() => listeners.forEach((cb) => cb()))
  }
}

async function openOne(): Promise<HTMLElement> {
  const api = fakeApi()
  api.listSessions.mockResolvedValue([{ sessionId: 's1', title: 'Probe', cwd: 'C:\\w' }])
  api.loadSession.mockResolvedValue({ sessionId: 's1', configOptions: [] })
  render(<App api={api} />)
  await userEvent.click(await screen.findByRole('button', { name: 'Probe' }))
  return screen.getByRole('banner')
}

const NARROW = NARROW_RAIL_MAX - 200
const WIDE = NARROW_RAIL_MAX + 200

afterEach(() => vi.unstubAllGlobals())

test('a narrow window hides the rail even when it was left open', async () => {
  localStorage.setItem('layout.rail', '1')
  stubWidth(NARROW)
  const bar = await openOne()
  expect(screen.queryByText(/^Context/)).toBeNull()
  expect(within(bar).getByRole('button', { name: 'Show session rail' })).toBeInTheDocument()
})

test('the rail button shows it in a narrow window without changing the saved preference', async () => {
  stubWidth(NARROW)
  const bar = await openOne()
  await userEvent.click(within(bar).getByRole('button', { name: 'Show session rail' }))
  expect(screen.getByText(/^Context/)).toBeInTheDocument()
  expect(localStorage.getItem('layout.rail')).toBeNull()
  await userEvent.click(within(bar).getByRole('button', { name: 'Hide session rail' }))
  expect(screen.queryByText(/^Context/)).toBeNull()
  expect(localStorage.getItem('layout.rail')).toBeNull()
})

test('widening the window brings back the saved preference; narrowing again hides it', async () => {
  localStorage.setItem('layout.rail', '1')
  const resize = stubWidth(NARROW)
  const bar = await openOne()
  await userEvent.click(within(bar).getByRole('button', { name: 'Show session rail' }))
  expect(screen.getByText(/^Context/)).toBeInTheDocument()
  resize(WIDE)
  expect(screen.getByText(/^Context/)).toBeInTheDocument() // saved preference: open
  resize(NARROW)
  expect(screen.queryByText(/^Context/)).toBeNull() // choice made while narrow is forgotten
  // saved "closed" stays closed after widening
  await userEvent.click(within(bar).getByRole('button', { name: 'Show session rail' }))
  resize(WIDE)
  await userEvent.click(within(bar).getByRole('button', { name: 'Hide session rail' }))
  resize(NARROW)
  resize(WIDE)
  expect(screen.queryByText(/^Context/)).toBeNull()
})

test('a wide window defaults collapsed and toggling saves the preference', async () => {
  stubWidth(WIDE)
  const bar = await openOne()
  expect(screen.queryByText(/^Context/)).toBeNull()
  expect(localStorage.getItem('layout.rail')).toBeNull()
  await userEvent.click(within(bar).getByRole('button', { name: 'Show session rail' }))
  expect(screen.getByText(/^Context/)).toBeInTheDocument()
  expect(localStorage.getItem('layout.rail')).toBe('1')
  await userEvent.click(within(bar).getByRole('button', { name: 'Hide session rail' }))
  expect(screen.queryByText(/^Context/)).toBeNull()
  expect(localStorage.getItem('layout.rail')).toBe('0')
})
