import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Chat } from '../../src/renderer/src/components/Chat'
import { Composer } from '../../src/renderer/src/components/Composer'
import { Markdown } from '../../src/renderer/src/components/Markdown'
import { applyHostEvent } from '../../src/shared/transcript'
import { fakeApi, fx, turn1View } from './helpers'

test('PermissionCard accepts y/a/n when focus is outside editable controls and blocks modifiers, inputs, and open dialogs', async () => {
  const api = fakeApi()
  const view = applyHostEvent(turn1View(), {
    kind: 'permission',
    requestKey: 'rk1',
    params: { ...fx('permission-write.json'), canRemember: true }
  })
  const { container } = render(
    <div>
      <input aria-label="Other field" />
      <div contentEditable suppressContentEditableWarning data-testid="editable">
        note
      </div>
      <Chat view={view} api={api} />
    </div>
  )

  const card = screen.getByTestId('permission-card')
  expect(within(card).getByText('Y', { selector: '.perm-kbd' })).toBeInTheDocument()
  expect(within(card).getByText('A', { selector: '.perm-kbd' })).toBeInTheDocument()
  expect(within(card).getByText('N', { selector: '.perm-kbd' })).toBeInTheDocument()

  // Blocked while typing in an input or contentEditable
  const otherInput = screen.getByRole('textbox', { name: 'Other field' })
  otherInput.focus()
  await userEvent.keyboard('y')
  await userEvent.keyboard('a')
  await userEvent.keyboard('n')
  expect(api.resolvePermission).not.toHaveBeenCalled()

  const editable = screen.getByTestId('editable')
  fireEvent.keyDown(editable, { key: 'y' })
  expect(api.resolvePermission).not.toHaveBeenCalled()

  // Blocked when modifiers are held
  fireEvent.keyDown(document.body, { key: 'y', ctrlKey: true })
  fireEvent.keyDown(document.body, { key: 'a', altKey: true })
  fireEvent.keyDown(document.body, { key: 'n', metaKey: true })
  fireEvent.keyDown(document.body, { key: 'y', shiftKey: true })
  expect(api.resolvePermission).not.toHaveBeenCalled()

  // Blocked when a native <dialog open> palette (e.g. Ctrl+K) is open
  const dlg = document.createElement('dialog')
  dlg.setAttribute('open', '')
  container.appendChild(dlg)
  fireEvent.keyDown(document.body, { key: 'y' })
  expect(api.resolvePermission).not.toHaveBeenCalled()
  dlg.remove()

  // Active outside editable controls with no modifiers/dialogs
  document.body.focus()
  fireEvent.keyDown(document.body, { key: 'y' })
  expect(api.resolvePermission).toHaveBeenLastCalledWith('s1', 'rk1', 'allow', false)
  fireEvent.keyDown(document.body, { key: 'a' })
  expect(api.resolvePermission).toHaveBeenLastCalledWith('s1', 'rk1', 'allow', true)
  fireEvent.keyDown(document.body, { key: 'n' })
  expect(api.resolvePermission).toHaveBeenLastCalledWith('s1', 'rk1', 'deny', false)
})

test('when multiple PermissionCards are open, only the first unresolved card handles Y/A/N and renders key hints', () => {
  const api = fakeApi()
  let view = applyHostEvent(turn1View(), {
    kind: 'permission',
    requestKey: 'rk1',
    params: { ...fx('permission-write.json'), canRemember: true }
  })
  view = applyHostEvent(view, {
    kind: 'permission',
    requestKey: 'rk2',
    params: { ...fx('permission-write.json'), canRemember: true }
  })
  render(<Chat view={view} api={api} />)

  const cards = screen.getAllByTestId('permission-card')
  expect(cards).toHaveLength(2)
  expect(cards[0].querySelectorAll('.perm-kbd')).toHaveLength(3)
  expect(cards[1].querySelectorAll('.perm-kbd')).toHaveLength(0)

  fireEvent.keyDown(document.body, { key: 'a' })
  expect(api.resolvePermission).toHaveBeenCalledTimes(1)
  expect(api.resolvePermission).toHaveBeenCalledWith('s1', 'rk1', 'allow', true)
})

test('picking from composer PillMenus (mode, model, more options) returns focus to the composer textarea', async () => {
  const api = fakeApi()
  const base = turn1View()
  const view = {
    ...base,
    configOptions: [
      ...base.configOptions,
      {
        id: 'speed',
        name: 'speed',
        currentValue: 'standard',
        options: [
          { value: 'standard', name: 'standard' },
          { value: 'fast', name: 'fast' }
        ]
      }
    ]
  }
  render(<Composer view={view} sessionId="s1" api={api} queue={[]} />)
  const textarea = screen.getByRole('textbox', { name: 'Message' })

  await userEvent.click(screen.getByRole('button', { name: /^Permission mode/ }))
  await userEvent.click(screen.getByRole('menuitemradio', { name: /^Plan/ }))
  expect(textarea).toHaveFocus()

  await userEvent.click(screen.getByRole('button', { name: /^Model/ }))
  await userEvent.click(screen.getByRole('menuitemradio', { name: /^Low/ }))
  expect(textarea).toHaveFocus()

  await userEvent.click(screen.getByRole('button', { name: /^More options/ }))
  await userEvent.click(screen.getByRole('menuitemradio', { name: /^fast/ }))
  expect(textarea).toHaveFocus()
})

test('Tab in focused empty composer cycles safe modes optimistically, skips unavailable modes, never enters full-access, and rolls back on failure', async () => {
  const api = fakeApi()
  let rejectNext: ((err: Error) => void) | null = null
  api.setConfig.mockImplementation(
    () =>
      new Promise((_resolve, reject) => {
        rejectNext = reject
      })
  )
  const base = turn1View()
  const view = {
    ...base,
    configOptions: base.configOptions.map((o) =>
      o.id === 'mode'
        ? {
            ...o,
            currentValue: 'default',
            options: [
              { value: 'default', name: 'Default' },
              { value: 'auto', name: 'Auto' },
              { value: 'plan', name: 'Plan' },
              { value: 'full-access', name: 'Full Access' }
            ]
          }
        : o
    )
  }
  render(<Composer view={view} sessionId="s1" api={api} queue={[]} />)
  const textarea = screen.getByRole('textbox', { name: 'Message' })
  const pill = screen.getByRole('button', { name: /^Permission mode/ })

  textarea.focus()
  await userEvent.tab()
  // Skips missing accept-edits -> lands optimistically on auto before setConfig settles
  expect(api.setConfig).toHaveBeenLastCalledWith('s1', 'mode', 'auto')
  expect(pill).toHaveTextContent('Auto')
  expect(pill).toHaveAttribute('data-tone', 'auto')
  expect(pill).toHaveClass('mode-flash')

  await userEvent.tab()
  expect(api.setConfig).toHaveBeenLastCalledWith('s1', 'mode', 'plan')
  expect(pill).toHaveTextContent('Plan')

  await userEvent.tab()
  // Never auto-enters full-access; wraps back to default
  expect(api.setConfig).toHaveBeenLastCalledWith('s1', 'mode', 'default')
  expect(pill).toHaveTextContent('Default')

  // Failure on latest call rolls pill back to server value
  await userEvent.tab()
  expect(pill).toHaveTextContent('Auto')
  rejectNext!(new Error('failed'))
  await screen.findByText('Default', { selector: '[data-control="mode"] .label' })

  // Non-empty composer lets Tab behave normally instead of cycling mode
  api.setConfig.mockClear()
  await userEvent.type(textarea, 'hello')
  await userEvent.tab()
  expect(api.setConfig).not.toHaveBeenCalled()
})

test('Tab does not cycle when a PillMenu is open or Shift+Tab is pressed', async () => {
  const api = fakeApi()
  render(<Composer view={turn1View()} sessionId="s1" api={api} queue={[]} />)
  const textarea = screen.getByRole('textbox', { name: 'Message' })
  textarea.focus()
  await userEvent.tab({ shift: true })
  expect(api.setConfig).not.toHaveBeenCalled()

  await userEvent.click(screen.getByRole('button', { name: /^Permission mode/ }))
  await userEvent.tab()
  expect(api.setConfig).not.toHaveBeenCalled()
})

test('while running, Enter queues while Ctrl+Enter interrupts and sends immediately (respecting IME composition)', async () => {
  const api = fakeApi()
  api.send.mockResolvedValue('queued')
  const running = applyHostEvent(turn1View(), { kind: 'turn_start', text: 'x' })
  render(<Composer view={running} sessionId="s1" api={api} queue={[]} />)
  const textarea = screen.getByRole('textbox', { name: 'Message' })

  await userEvent.type(textarea, 'queued item{Enter}')
  expect(api.send).toHaveBeenLastCalledWith('s1', 'queued item')

  await userEvent.type(textarea, 'urgent item')
  // IME composition suppresses Ctrl+Enter
  fireEvent.keyDown(textarea, { key: 'Enter', ctrlKey: true, isComposing: true })
  expect(api.send).toHaveBeenCalledTimes(1)

  fireEvent.keyDown(textarea, { key: 'Enter', ctrlKey: true })
  expect(api.send).toHaveBeenLastCalledWith('s1', 'urgent item', undefined, true)
})

test('double-Esc cancels a running turn within 1.5s with footer hint and ignores open overlays', () => {
  vi.useFakeTimers()
  try {
    const api = fakeApi()
    const running = applyHostEvent(turn1View(), { kind: 'turn_start', text: 'x' })
    const { container } = render(<Composer view={running} sessionId="s1" api={api} queue={[]} />)

    // Open overlay (<dialog open>) blocks double-Esc arming/cancelling
    const dlg = document.createElement('dialog')
    dlg.setAttribute('open', '')
    container.appendChild(dlg)
    fireEvent.keyDown(document.body, { key: 'Escape' })
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(api.cancel).not.toHaveBeenCalled()
    expect(screen.queryByText('Press Esc again to stop')).toBeNull()
    dlg.remove()

    // A closed <dialog> containing a dormant listbox (like CommandMenu) does not block double-Esc
    const closedDlg = document.createElement('dialog')
    const dormantList = document.createElement('div')
    dormantList.setAttribute('role', 'listbox')
    closedDlg.appendChild(dormantList)
    container.appendChild(closedDlg)

    // First Esc arms and displays hint without cancelling
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(api.cancel).not.toHaveBeenCalled()
    expect(screen.getByText('Press Esc again to stop')).toBeInTheDocument()

    // Waiting past 1.5s disarms
    act(() => {
      vi.advanceTimersByTime(1600)
    })
    expect(screen.queryByText('Press Esc again to stop')).toBeNull()

    // Double-Esc within 1.5s cancels and clears hint
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(api.cancel).not.toHaveBeenCalled()
    act(() => {
      vi.advanceTimersByTime(800)
    })
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(api.cancel).toHaveBeenCalledTimes(1)
    expect(api.cancel).toHaveBeenCalledWith('s1')
    expect(screen.queryByText('Press Esc again to stop')).toBeNull()
  } finally {
    vi.useRealTimers()
  }
})

test('fenced Markdown code blocks render language badge and copy button that copies raw code and shows .copied state', async () => {
  const writeText = vi.fn(async () => {})
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText }
  })
  const sample = ['```ts', 'const answer = 42', '```', '', 'Inline `x = 1` stays inline.'].join(
    '\n'
  )
  const { container } = render(<Markdown text={sample} live />)

  const block = container.querySelector('.code-block')
  expect(block).not.toBeNull()
  expect(
    within(block as HTMLElement).getByText('ts', { selector: '.code-lang' })
  ).toBeInTheDocument()
  const copyBtn = within(block as HTMLElement).getByRole('button', { name: 'Copy code' })
  await userEvent.click(copyBtn)
  expect(writeText).toHaveBeenCalledWith('const answer = 42\n')
  expect(copyBtn).toHaveClass('copied')
  expect(copyBtn).toHaveAttribute('aria-label', 'Copied')

  // Inline code is untouched (only 1 code-block wrapper)
  expect(container.querySelectorAll('.code-block')).toHaveLength(1)
})
