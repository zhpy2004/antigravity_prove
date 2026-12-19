import { act, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Chat } from '../../src/renderer/src/components/Chat'
import { useSessions } from '../../src/renderer/src/store'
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

test('mode pill opens a menu; picking Plan → setConfig and the menu closes', async () => {
  const api = fakeApi()
  render(<Composer view={turn1View()} sessionId="s1" api={api} queue={[]} />)
  const pill = screen.getByRole('button', { name: /^Permission mode/ })
  expect(pill).toHaveTextContent('Default')
  await userEvent.click(pill)
  await userEvent.click(screen.getByRole('menuitemradio', { name: /^Plan/ }))
  expect(api.setConfig).toHaveBeenCalledWith('s1', 'mode', 'plan')
  expect(screen.queryByRole('menu')).toBeNull()
})

test('model pill shows model and thinking level; one menu sets either', async () => {
  const api = fakeApi()
  render(<Composer view={turn1View()} sessionId="s1" api={api} queue={[]} />)
  const pill = screen.getByRole('button', { name: /^Model/ })
  expect(pill).toHaveTextContent('Gemini 4 Hydrogen')
  expect(pill).toHaveTextContent('High')
  await userEvent.click(pill)
  const menu = screen.getByRole('menu')
  expect(within(menu).getByRole('menuitemradio', { name: /Gemini 4 Hydrogen/ })).toHaveAttribute(
    'aria-checked',
    'true'
  )
  await userEvent.click(within(menu).getByRole('menuitemradio', { name: /Gemini 3\.8 Flash/ }))
  expect(api.setConfig).toHaveBeenCalledWith('s1', 'model', 'gemini-3.8-flash')
  await userEvent.click(pill)
  await userEvent.click(screen.getByRole('menuitemradio', { name: /^Low/ }))
  expect(api.setConfig).toHaveBeenCalledWith('s1', 'thought_level', 'low')
})

test('controls in order: folder, mode, model, tier badge', () => {
  render(<Composer view={turn1View()} sessionId="s1" api={fakeApi()} queue={[]} />)
  const bar = screen.getByTestId('composer-controls')
  const labels = [...bar.querySelectorAll('[data-control]')].map((c) =>
    c.getAttribute('data-control')
  )
  expect(labels).toEqual(['folder', 'mode', 'model', 'tier'])
  expect(within(bar).getByText('proj')).toBeInTheDocument()
  expect(within(bar).getByText('Antigravity Starter Quota')).toBeInTheDocument()
})

test('Ctrl+Shift+M / I / E open the mode menu, the model menu, and its thinking section', async () => {
  render(<Composer view={turn1View()} sessionId="s1" api={fakeApi()} queue={[]} />)
  await userEvent.keyboard('{Control>}{Shift>}M{/Shift}{/Control}')
  expect(screen.getByRole('menu', { name: 'Permission mode' })).toBeInTheDocument()
  expect(screen.getByRole('menuitemradio', { name: /^Default/ })).toHaveFocus()
  await userEvent.keyboard('{Control>}{Shift>}I{/Shift}{/Control}')
  expect(screen.getByRole('menu', { name: 'Model' })).toBeInTheDocument()
  expect(screen.getByRole('menuitemradio', { name: /Gemini 4 Hydrogen/ })).toHaveFocus()
  await userEvent.keyboard('{Control>}{Shift>}E{/Shift}{/Control}')
  expect(screen.getByRole('menuitemradio', { name: /^High/ })).toHaveFocus()
})

test('Esc closes an open menu without interrupting a running turn', async () => {
  const api = fakeApi()
  render(
    <Composer
      view={applyHostEvent(turn1View(), { kind: 'turn_start', text: 'x' })}
      sessionId="s1"
      api={api}
      queue={[]}
    />
  )
  await userEvent.click(screen.getByRole('button', { name: /^Permission mode/ }))
  await userEvent.keyboard('{Escape}')
  expect(screen.queryByRole('menu')).toBeNull()
  expect(api.cancel).not.toHaveBeenCalled()
})

test('send button: disabled when empty, sends text; while running and empty it is a Stop button', async () => {
  const api = fakeApi()
  const { rerender } = render(<Composer view={turn1View()} sessionId="s1" api={api} queue={[]} />)
  const send = screen.getByRole('button', { name: 'Send' })
  expect(send).toBeDisabled()
  await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), 'hi')
  await userEvent.click(screen.getByRole('button', { name: 'Send' }))
  expect(api.send).toHaveBeenCalledWith('s1', 'hi')
  rerender(
    <Composer
      view={applyHostEvent(turn1View(), { kind: 'turn_start', text: 'x' })}
      sessionId="s1"
      api={api}
      queue={[]}
    />
  )
  await userEvent.click(screen.getByRole('button', { name: 'Stop' }))
  expect(api.cancel).toHaveBeenCalledWith('s1')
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

test('a cleaned-up worktree session disables the input and says why', async () => {
  const api = fakeApi()
  render(<Composer view={turn1View()} sessionId="s1" api={api} queue={[]} worktreeCleaned />)
  expect(input()).toBeDisabled()
  expect(input()).toHaveAttribute('placeholder', "This session's worktree has been cleaned up")
})

test('Chat shows the cleaned-up note on top; a refused load shows the read-only empty state', () => {
  const api = fakeApi()
  const { rerender } = render(<Chat view={turn1View()} mode="normal" api={api} worktreeCleaned />)
  expect(screen.getByRole('note')).toHaveTextContent("This session's worktree has been cleaned up")
  rerender(
    <Chat
      view={{ ...turn1View(), items: [], worktreeGone: true }}
      mode="normal"
      api={api}
      worktreeCleaned
    />
  )
  expect(screen.getByRole('note')).toHaveTextContent(
    "The worktree was cleaned up; this history can't be loaded"
  )
})

test('selectSession on a cleaned-up worktree whose load fails ends in the empty state, not an error', async () => {
  const api = fakeApi()
  api.loadSession.mockRejectedValue(new Error('cwd not found'))
  const { result } = renderHook(() => useSessions(api))
  act(() =>
    result.current.selectSession({
      sessionId: 'gone',
      cwd: 'E:/r/.agy/worktrees/a',
      worktree: 'removed'
    })
  )
  await waitFor(() => expect(result.current.views.gone?.worktreeGone).toBe(true))
  expect(result.current.views.gone.loading).toBe(false)
  expect(result.current.views.gone.items.some((i) => i.type === 'notice')).toBe(false)
})

test('unknown selectable configOptions appear in More options menu, unlocalized values stay selectable, and keyboard Home/End/Esc work', async () => {
  const api = fakeApi()
  const base = turn1View()
  const view = {
    ...base,
    configOptions: [
      ...base.configOptions.map((o) =>
        o.id === 'thought_level'
          ? {
              ...o,
              currentValue: 'max',
              options: [
                { value: 'none', name: 'none' },
                ...o.options,
                { value: 'max', name: 'max' }
              ]
            }
          : o
      ),
      {
        id: 'speed',
        name: 'speed',
        currentValue: 'standard',
        options: [
          { value: 'standard', name: 'standard', description: 'Standard latency' },
          { value: 'fast', name: 'fast', description: 'Lower latency' }
        ]
      },
      {
        id: 'reasoning_budget',
        name: 'reasoning_budget',
        currentValue: '16k',
        options: [
          { value: 'auto', name: 'auto' },
          { value: '16k', name: '16k' }
        ]
      },
      {
        id: 'empty_dim',
        name: 'empty_dim',
        currentValue: '',
        options: []
      }
    ]
  }
  const defaultOptions = view.configOptions.map((o) =>
    o.id === 'reasoning_budget' ? { ...o, currentValue: 'auto' } : o
  )
  render(
    <Composer
      view={view}
      sessionId="s1"
      api={api}
      queue={[]}
      defaultConfigOptions={defaultOptions}
    />
  )

  const bar = screen.getByTestId('composer-controls')
  const labels = [...bar.querySelectorAll('[data-control]')].map((c) =>
    c.getAttribute('data-control')
  )
  expect(labels).toEqual(['folder', 'mode', 'model', 'more', 'tier'])

  // Unlocalized thinking level 'max' renders raw and 'none' is selectable.
  const modelPill = screen.getByRole('button', { name: /^Model/ })
  expect(modelPill).toHaveTextContent('max')
  await userEvent.click(modelPill)
  await userEvent.click(screen.getByRole('menuitemradio', { name: /^none/ }))
  expect(api.setConfig).toHaveBeenCalledWith('s1', 'thought_level', 'none')

  // More options shows non-default count badge (1: reasoning_budget differs from default 'auto').
  const moreBtn = screen.getByRole('button', { name: /^More options/ })
  expect(moreBtn).toHaveTextContent('1')
  await userEvent.click(moreBtn)
  const menu = screen.getByRole('menu', { name: 'More options' })
  expect(within(menu).queryByRole('group', { name: 'empty_dim' })).toBeNull()
  expect(within(menu).getByRole('group', { name: 'speed' })).toBeInTheDocument()
  expect(within(menu).getByRole('group', { name: 'reasoning_budget' })).toBeInTheDocument()

  // Keyboard Home / End / Escape restores focus to trigger without cancelling.
  await userEvent.keyboard('{End}')
  expect(within(menu).getByRole('menuitemradio', { name: /^16k/ })).toHaveFocus()
  await userEvent.keyboard('{Home}')
  expect(within(menu).getByRole('menuitemradio', { name: /^standard/ })).toHaveFocus()
  await userEvent.keyboard('{Escape}')
  expect(screen.queryByRole('menu', { name: 'More options' })).toBeNull()
  expect(moreBtn).toHaveFocus()

  await userEvent.click(moreBtn)
  await userEvent.click(screen.getByRole('menuitemradio', { name: /^fast/ }))
  expect(api.setConfig).toHaveBeenCalledWith('s1', 'speed', 'fast')
})
