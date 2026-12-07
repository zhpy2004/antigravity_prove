import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { BrowserPanel, DevButtons } from '../../src/renderer/src/components/DevPanels'
import { useDevDock, reference } from '../../src/renderer/src/components/dev-dock'
import { Composer } from '../../src/renderer/src/components/Composer'
import { fakeApi, turn1View } from './helpers'
import type { DevAction, DevEvent } from '../../src/shared/dev-workspace'

function setup() {
  const api = fakeApi()
  const listeners = new Set<(e: DevEvent) => void>()
  api.onHost.mockImplementation((fn) => {
    listeners.add(fn)
    return () => listeners.delete(fn)
  })
  const emit = (e: DevEvent): void => {
    act(() => {
      listeners.forEach((fn) => fn(e))
    })
  }

  function Layout({ id }: { id: string }) {
    const dock = useDevDock(api, id)
    return (
      <>
        <DevButtons dock={dock} />
        {dock.active?.kind === 'browser' && <BrowserPanel key={id} dock={dock} />}
      </>
    )
  }
  const user = userEvent.setup()
  const ui = render(<Layout id="s1" />)
  return { api, emit, user, select: (id: string) => ui.rerender(<Layout id={id} />) }
}
test('panel shortcuts and model requests preserve separate layouts without stealing another session', async () => {
  const { api, emit, select } = setup()
  fireEvent.keyDown(window, { key: 'b', code: 'KeyB', ctrlKey: true, shiftKey: true })

  await waitFor(() => expect(api.dev).toHaveBeenCalledWith('s1', { kind: 'profiles' }))
  const toggle = screen.getByRole('button', { name: 'Tools' })
  expect(toggle).toHaveAttribute('aria-pressed', 'true')
  select('s2')
  expect(toggle).toHaveAttribute('aria-pressed', 'false')
  emit({ type: 'dev', sessionId: 's1', event: 'show', pane: 'terminal', id: 'pty' })
  expect(toggle).toHaveAttribute('aria-pressed', 'false')
  select('s1')
  expect(toggle).toHaveAttribute('aria-pressed', 'true')
  expect(screen.queryByLabelText('Built-in browser')).toBeNull()
  emit({ type: 'dev', sessionId: 's1', event: 'shortcut', key: 'browser' })
  expect(screen.getByLabelText('Built-in browser')).toBeInTheDocument()
  emit({ type: 'dev', sessionId: 's1', event: 'shortcut', key: 'browser' })
  expect(toggle).toHaveAttribute('aria-pressed', 'false')
})
test('new preview uses a typed command only on explicit start and reports occupied ports', async () => {
  const { api, user } = setup()
  api.dev.mockImplementation(async (_id: string, a: DevAction) => {
    if (a.kind === 'custom') throw Error('DEV_PORT')
    return { terminals: [] }
  })
  fireEvent.keyDown(window, { key: 'b', code: 'KeyB', ctrlKey: true, shiftKey: true })
  const start = screen.getByRole('button', { name: 'Start' })
  expect(start).toBeDisabled()
  await user.type(screen.getByLabelText('Start command'), 'npm run dev')
  await user.type(screen.getByLabelText('Optional port'), '8123')
  expect(api.dev).not.toHaveBeenCalledWith('s1', expect.objectContaining({ kind: 'custom' }))
  await user.click(start)
  expect(api.dev).toHaveBeenCalledWith('s1', { kind: 'custom', command: 'npm run dev', port: 8123 })
  expect(await screen.findByRole('alert')).toHaveTextContent('Port in use')
})
test('terminal and page references append only to the intended draft and never submit', () => {
  const api = fakeApi()
  render(<Composer view={turn1View()} sessionId="s1" api={api} queue={[]} />)
  const box = screen.getByRole('textbox')
  fireEvent.change(box, { target: { value: 'review' } })
  act(() => {
    reference('other', 'private')
    reference('s1', 'terminal output')
    reference('s1', '<main>')
  })
  expect(box).toHaveValue('review\nterminal output\n\n<main>\n')
  expect(api.send).not.toHaveBeenCalled()
})
