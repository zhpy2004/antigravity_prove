import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '../../src/renderer/src/App'
import { Composer } from '../../src/renderer/src/components/Composer'
import { Welcome } from '../../src/renderer/src/components/Welcome'
import { applyHostEvent } from '../../src/shared/transcript'
import type { ManagerEvent, SessionView } from '../../src/shared/types'
import { fakeApi, fx, turn1View } from './helpers'

const COMMANDS = [
  { name: 'schedule', description: 'Run an instruction on a recurring schedule.' },
  { name: 'swarm', description: '(Preview & Quota Heavy) Run a swarm of agents.' },
  { name: 'compact', description: 'Compact the conversation now.' }
]
const withCommands = (v: SessionView): SessionView => ({ ...v, commands: COMMANDS })

test('typing / lists the session commands; more letters narrow it', async () => {
  render(<Composer view={withCommands(turn1View())} sessionId="s1" api={fakeApi()} queue={[]} />)
  const box = screen.getByRole('textbox', { name: 'Message' })
  await userEvent.type(box, '/')
  const list = screen.getByRole('listbox', { name: 'Commands' })
  expect(
    within(list)
      .getAllByRole('option')
      .map((o) => o.querySelector('.cmd-name')?.textContent)
  ).toEqual(['/schedule', '/swarm', '/compact'])
  await userEvent.type(box, 'sch')
  expect(within(screen.getByRole('listbox')).getAllByRole('option')).toHaveLength(1)
})

test('arrows move, Enter fills the command instead of sending', async () => {
  const api = fakeApi()
  render(<Composer view={withCommands(turn1View())} sessionId="s1" api={api} queue={[]} />)
  const box = screen.getByRole('textbox', { name: 'Message' })
  await userEvent.type(box, '/')
  await userEvent.keyboard('{ArrowDown}{ArrowDown}{ArrowUp}')
  expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true')
  await userEvent.keyboard('{Enter}')
  expect(box).toHaveValue('/swarm ')
  expect(api.send).not.toHaveBeenCalled()
  expect(screen.queryByRole('listbox')).toBeNull()
})

test('quota-heavy commands are marked', async () => {
  render(<Composer view={withCommands(turn1View())} sessionId="s1" api={fakeApi()} queue={[]} />)
  await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), '/sw')
  expect(within(screen.getByRole('option')).getByText('Uses a lot of quota')).toBeInTheDocument()
})

test('Esc closes the menu without interrupting a running turn', async () => {
  const api = fakeApi()
  const running = applyHostEvent(withCommands(turn1View()), { kind: 'turn_start', text: 'x' })
  render(<Composer view={running} sessionId="s1" api={api} queue={[]} />)
  await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), '/')
  await userEvent.keyboard('{Escape}')
  expect(screen.queryByRole('listbox')).toBeNull()
  expect(api.cancel).not.toHaveBeenCalled()
})

test('the welcome screen uses the last command list it saw; none means no menu', async () => {
  const { unmount } = render(<Welcome api={fakeApi()} onCreated={vi.fn()} commands={COMMANDS} />)
  await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), '/com')
  expect(screen.getByRole('option')).toHaveTextContent('/compact')
  unmount()
  render(<Welcome api={fakeApi()} onCreated={vi.fn()} />)
  await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), '/')
  expect(screen.queryByRole('listbox')).toBeNull()
})

test('a session receiving its command list saves it for the welcome screen', async () => {
  const api = fakeApi()
  let emit: (e: ManagerEvent) => void = () => {}
  api.onEvent.mockImplementation((cb: (e: ManagerEvent) => void) => {
    emit = cb
    return () => {}
  })
  api.listSessions.mockResolvedValue([{ sessionId: 's1', title: 'Probe', cwd: 'C:\\w' }])
  api.loadSession.mockResolvedValue({
    sessionId: 's1',
    configOptions: fx('session-new.json').configOptions
  })
  render(<App api={api} />)
  await userEvent.click(await screen.findByRole('button', { name: 'Probe' }))
  act(() =>
    emit({
      sessionId: 's1',
      type: 'update',
      update: { sessionUpdate: 'available_commands_update', availableCommands: COMMANDS }
    })
  )
  await vi.waitFor(() =>
    expect(api.updateSettings).toHaveBeenCalledWith({ lastCommands: COMMANDS })
  )
})
