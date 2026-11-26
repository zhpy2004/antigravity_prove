import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Composer } from '../../src/renderer/src/components/Composer'
import { applyHostEvent } from '../../src/shared/transcript'
import type { QueuedPrompt } from '../../src/shared/types'
import { fakeApi, turn1View } from './helpers'

const input = () => screen.getByRole('textbox', { name: 'Message' })

test('Enter sends and clears; Shift+Enter inserts a newline', async () => {
  const api = fakeApi()
  render(<Composer view={turn1View()} sessionId="s1" api={api} queue={[]} />)
  await userEvent.type(input(), 'line one{Shift>}{Enter}{/Shift}line two')
  expect(api.send).not.toHaveBeenCalled()
  expect(input()).toHaveValue('line one\nline two')
  await userEvent.type(input(), '{Enter}')
  expect(api.send).toHaveBeenCalledWith('s1', 'line one\nline two')
  expect(input()).toHaveValue('')
})

test('empty input does not send', async () => {
  const api = fakeApi()
  render(<Composer view={turn1View()} sessionId="s1" api={api} queue={[]} />)
  await userEvent.type(input(), '   {Enter}')
  expect(api.send).not.toHaveBeenCalled()
})

test('Esc cancels only while running', async () => {
  const api = fakeApi()
  const idle = turn1View()
  const { rerender } = render(<Composer view={idle} sessionId="s1" api={api} queue={[]} />)
  await userEvent.type(input(), '{Escape}')
  expect(api.cancel).not.toHaveBeenCalled()
  rerender(
    <Composer
      view={applyHostEvent(idle, { kind: 'turn_start', text: 'x' })}
      sessionId="s1"
      api={api}
      queue={[]}
    />
  )
  await userEvent.type(input(), '{Escape}')
  expect(api.cancel).toHaveBeenCalledWith('s1')
})

test('while running, Enter still goes through api.send (which queues)', async () => {
  const api = fakeApi()
  api.send.mockResolvedValue('queued')
  render(
    <Composer
      view={applyHostEvent(turn1View(), { kind: 'turn_start', text: 'x' })}
      sessionId="s1"
      api={api}
      queue={[]}
    />
  )
  await userEvent.type(input(), 'later{Enter}')
  expect(api.send).toHaveBeenCalledWith('s1', 'later')
})

test('mode dropdown → setConfig; controls in order; tier badge shown', async () => {
  const api = fakeApi()
  render(<Composer view={turn1View()} sessionId="s1" api={api} queue={[]} />)
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Permission mode' }), 'Plan')
  expect(api.setConfig).toHaveBeenCalledWith('s1', 'mode', 'plan')
  await userEvent.selectOptions(
    screen.getByRole('combobox', { name: 'Model' }),
    'Gemini 4 Hydrogen'
  )
  expect(api.setConfig).toHaveBeenCalledWith('s1', 'model', 'gemini-4-hydrogen')
  expect(screen.getByText('Antigravity Starter Quota')).toBeInTheDocument()
  const bar = screen.getByTestId('composer-controls')
  const labels = [...bar.children].map((c) => c.getAttribute('data-control'))
  expect(labels).toEqual(['folder', 'mode', 'model', 'thought_level', 'tier'])
  expect(within(bar).getByText('proj')).toBeInTheDocument()
})

test('Ctrl+Shift+M / I / E focus the mode, model and thinking dropdowns', async () => {
  render(<Composer view={turn1View()} sessionId="s1" api={fakeApi()} queue={[]} />)
  await userEvent.keyboard('{Control>}{Shift>}M{/Shift}{/Control}')
  expect(screen.getByRole('combobox', { name: 'Permission mode' })).toHaveFocus()
  await userEvent.keyboard('{Control>}{Shift>}I{/Shift}{/Control}')
  expect(screen.getByRole('combobox', { name: 'Model' })).toHaveFocus()
  await userEvent.keyboard('{Control>}{Shift>}E{/Shift}{/Control}')
  expect(screen.getByRole('combobox', { name: 'Thinking level' })).toHaveFocus()
})

test('QueueList: Send now, Remove, Edit in composer', async () => {
  const api = fakeApi()
  const queue: QueuedPrompt[] = [
    { id: 'q1', sessionId: 's1', text: 'first queued', createdAt: 1 },
    { id: 'q2', sessionId: 's1', text: 'second queued', createdAt: 2 }
  ]
  render(<Composer view={turn1View()} sessionId="s1" api={api} queue={queue} />)
  const rows = screen.getAllByTestId('queue-row')
  await userEvent.click(within(rows[0]).getByRole('button', { name: 'Send now' }))
  expect(api.sendNow).toHaveBeenCalledWith('s1', 'q1')
  await userEvent.click(within(rows[1]).getByRole('button', { name: 'Remove' }))
  expect(api.queueOp).toHaveBeenCalledWith({ kind: 'remove', id: 'q2' })
  await userEvent.click(within(rows[0]).getByRole('button', { name: 'Edit in composer' }))
  expect(input()).toHaveValue('first queued')
  expect(api.queueOp).toHaveBeenCalledWith({ kind: 'remove', id: 'q1' })
})
