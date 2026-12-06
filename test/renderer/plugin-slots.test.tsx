import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi, type Mock } from 'vitest'
import { applyUpdate, emptyView } from '../../src/shared/transcript'
import type { SessionView } from '../../src/shared/types'
import { I18nContext, makeI18n } from '../../src/renderer/src/i18n'
import { Chat } from '../../src/renderer/src/components/Chat'
import { ContextMenu } from '../../src/renderer/src/components/SelectionMenu'
import type { PluginInfo } from '../../src/shared/plugin-api'
import type { RendererPlugin } from '../../src/renderer/src/plugins/api'
import { PluginProvider } from '../../src/renderer/src/plugins/PluginProvider'
import { TitleBar } from '../../src/renderer/src/components/TitleBar'
import { FilesCard } from '../../src/renderer/src/components/RailCards'
import { fakeApi } from './helpers'
import { fakeRenderer, throwingRenderer } from '../fixtures/plugins/fake.renderer'

const info = (p: RendererPlugin, over: Partial<PluginInfo> = {}): PluginInfo => ({
  ...p.manifest,
  enabled: true,
  ...over
})

afterEach(() => {
  vi.restoreAllMocks()
})

/** Mounts the real title bar inside a plugin provider whose list says `infos` are installed. */
async function renderBar(
  plugins: RendererPlugin[],
  infos: PluginInfo[],
  bar: { mode?: 'normal' } = { mode: 'normal' }
): Promise<void> {
  const api = fakeApi()
  api.pluginList.mockResolvedValue(infos)
  render(
    <PluginProvider api={api} plugins={plugins} activeSession={() => null} openSettings={() => {}}>
      <TitleBar sidebarOpen onToggleSidebar={() => {}} onModeChange={() => {}} {...bar} />
    </PluginProvider>
  )
  await act(async () => {})
}

function follows(a: Node, b: Node): boolean {
  return Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
}

test('titlebar items render between the view switch and the language button', async () => {
  await renderBar([fakeRenderer], [info(fakeRenderer)])
  const item = await screen.findByTestId('fake-titlebarItems')
  const views = screen.getByRole('radiogroup')
  const lang = screen.getByRole('button', { name: /switch to|切换到/i })
  expect(follows(views, item)).toBe(true)
  expect(follows(item, lang)).toBe(true)
  // wrapped in its own element inside the right-hand group
  const wrap = item.closest('.titlebar-plugin')
  expect(wrap).not.toBeNull()
  expect(wrap!.parentElement).toHaveClass('titlebar-right')
})

test('titlebar items still render when the view switch is absent', async () => {
  await renderBar([fakeRenderer], [info(fakeRenderer)], {})
  const item = await screen.findByTestId('fake-titlebarItems')
  expect(screen.queryByRole('radiogroup')).toBeNull()
  expect(follows(item, screen.getByRole('button', { name: /switch to|切换到/i }))).toBe(true)
})

test('with no plugins the title bar has no plugin wrappers', async () => {
  await renderBar([], [])
  expect(screen.getByRole('radiogroup')).toBeInTheDocument()
  expect(document.querySelector('.titlebar-plugin')).toBeNull()
})

test('a disabled plugin adds nothing to the title bar', async () => {
  await renderBar([fakeRenderer], [info(fakeRenderer, { enabled: false })])
  expect(screen.queryByTestId('fake-titlebarItems')).toBeNull()
  expect(document.querySelector('.titlebar-plugin')).toBeNull()
})

test('a throwing titlebar item hides itself without hurting the rest of the bar', async () => {
  const err = vi.spyOn(console, 'error').mockImplementation(() => {})
  await renderBar([throwingRenderer, fakeRenderer], [info(throwingRenderer), info(fakeRenderer)])
  // the healthy plugin's item and the built-in controls are all still there
  expect(await screen.findByTestId('fake-titlebarItems')).toBeInTheDocument()
  expect(screen.getByRole('radiogroup')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /switch to|切换到/i })).toBeInTheDocument()
  expect(err.mock.calls.some((c) => String(c[0]).includes('bad'))).toBe(true)
})

// ---------------------------------------------------------------------------------------------
// message toolbar and selection menu
// ---------------------------------------------------------------------------------------------

const RAW = '# Title\n\nSome **bold** reply text'

function chatView(): SessionView {
  return applyUpdate(emptyView('s1'), {
    sessionUpdate: 'agent_message_chunk',
    content: { type: 'text', text: RAW }
  })
}

/** The fake plugin with spies for the menu items' `run`. */
function spied(): { plugin: RendererPlugin; action: Mock; item: Mock } {
  const action = vi.fn()
  const item = vi.fn()
  const plugin: RendererPlugin = {
    ...fakeRenderer,
    slots: {
      ...fakeRenderer.slots,
      messageActions: [{ ...fakeRenderer.slots.messageActions![0], run: action }],
      selectionMenuItems: [{ ...fakeRenderer.slots.selectionMenuItems![0], run: item }]
    }
  }
  return { plugin, action, item }
}

async function renderChat(
  plugins: RendererPlugin[] = [],
  infos: PluginInfo[] = []
): Promise<{ chat: HTMLElement }> {
  const api = fakeApi()
  api.pluginList.mockResolvedValue(infos)
  render(
    <PluginProvider api={api} plugins={plugins} activeSession={() => null} openSettings={() => {}}>
      <Chat view={chatView()} mode="normal" api={api} />
    </PluginProvider>
  )
  await act(async () => {})
  return { chat: document.querySelector('.chat') as HTMLElement }
}

function stubClipboard(): Mock {
  const writeText = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  return writeText
}

/** Selects the text of an element with the real (jsdom) selection API. */
function select(el: Node): void {
  const sel = window.getSelection()!
  sel.removeAllRanges()
  const range = document.createRange()
  range.selectNodeContents(el)
  sel.addRange(range)
}

afterEach(() => {
  window.getSelection()?.removeAllRanges()
  Reflect.deleteProperty(navigator, 'clipboard')
})

test('message toolbar copies the raw text and says so', async () => {
  const writeText = stubClipboard()
  await renderChat()
  const bar = screen.getByRole('group', { name: 'Message actions' })
  await userEvent.click(within(bar).getByRole('button', { name: 'Copy' }))
  expect(writeText).toHaveBeenCalledWith(RAW)
  expect(await screen.findByText('Copied')).toBeInTheDocument()
})

test('a failed copy is reported instead of claiming success', async () => {
  const writeText = stubClipboard()
  writeText.mockRejectedValue(new Error('denied'))
  await renderChat()
  await userEvent.click(screen.getByRole('button', { name: 'Copy' }))
  expect(await screen.findByText("Couldn't copy")).toBeInTheDocument()
  expect(screen.queryByText('Copied')).toBeNull()
})

test('the toolbar is a real element inside the reply and reachable with the keyboard', async () => {
  await renderChat()
  const reply = document.querySelector('.msg.agent') as HTMLElement
  const bar = within(reply).getByRole('group', { name: 'Message actions' })
  expect(bar).toHaveClass('msg-actions')
  await userEvent.tab()
  expect(within(bar).getByRole('button', { name: 'Copy' })).toHaveFocus()
  // CSS shows it while a child has focus; the buttons are never display:none / disabled
  expect(bar.matches(':focus-within')).toBe(true)
})

test('a reply with no text has no toolbar', async () => {
  const api = fakeApi()
  const view = applyUpdate(emptyView('s1'), {
    sessionUpdate: 'agent_message_chunk',
    content: { type: 'text', text: '   ' }
  })
  render(<Chat view={view} mode="normal" api={api} />)
  expect(screen.queryByRole('group', { name: 'Message actions' })).toBeNull()
})

test('message toolbar shows plugin actions and passes the raw text', async () => {
  const { plugin, action } = spied()
  await renderChat([plugin], [info(plugin)])
  const bar = screen.getByRole('group', { name: 'Message actions' })
  const buttons = within(bar).getAllByRole('button')
  expect(buttons.map((b) => b.textContent)).toEqual(['Copy', 'Fake action'])
  expect(within(bar).getByTestId('fake-messageActions')).toBeInTheDocument()
  await userEvent.click(within(bar).getByRole('button', { name: 'Fake action' }))
  expect(action).toHaveBeenCalledWith({ sessionId: 's1', text: RAW })
})

test('a plugin action that throws does not crash the app', async () => {
  const err = vi.spyOn(console, 'error').mockImplementation(() => {})
  const { plugin, action } = spied()
  action.mockImplementation(() => {
    throw new Error('boom')
  })
  await renderChat([plugin], [info(plugin)])
  await userEvent.click(screen.getByRole('button', { name: 'Fake action' }))
  expect(action).toHaveBeenCalled()
  expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument()
  expect(err.mock.calls.some((c) => String(c[0]).includes('fake'))).toBe(true)
})

test('a plugin action that rejects is logged, not left unhandled', async () => {
  const err = vi.spyOn(console, 'error').mockImplementation(() => {})
  const { plugin, action } = spied()
  action.mockRejectedValue(new Error('async boom'))
  await renderChat([plugin], [info(plugin)])
  await userEvent.click(screen.getByRole('button', { name: 'Fake action' }))
  await act(async () => {})
  expect(err.mock.calls.some((c) => String(c[0]).includes('fake'))).toBe(true)
})

test('plugin action labels follow the UI language', async () => {
  const { plugin } = spied()
  const api = fakeApi()
  api.pluginList.mockResolvedValue([info(plugin)])
  render(
    <I18nContext.Provider value={makeI18n('zh', () => {})}>
      <PluginProvider
        api={api}
        plugins={[plugin]}
        activeSession={() => null}
        openSettings={() => {}}
      >
        <Chat view={chatView()} mode="normal" api={api} />
      </PluginProvider>
    </I18nContext.Provider>
  )
  await act(async () => {})
  expect(screen.getByRole('button', { name: '测试动作' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '复制' })).toBeInTheDocument()
})

test('a disabled plugin adds no message action or menu item', async () => {
  const { plugin } = spied()
  const { chat } = await renderChat([plugin], [info(plugin, { enabled: false })])
  expect(screen.queryByRole('button', { name: 'Fake action' })).toBeNull()
  select(chat.querySelector('.msg.agent')!)
  fireEvent.contextMenu(chat, { clientX: 10, clientY: 10 })
  expect(screen.queryByRole('menuitem', { name: 'Fake selection' })).toBeNull()
  expect(screen.getByRole('menuitem', { name: 'Copy' })).toBeInTheDocument()
})

test('context menu appears only with a selection inside the chat', async () => {
  const { chat } = await renderChat()
  // no selection: the browser's own menu stays
  const plain = fireEvent.contextMenu(chat, { clientX: 20, clientY: 30 })
  expect(plain).toBe(true) // not default-prevented
  expect(screen.queryByRole('menu')).toBeNull()

  // a selection outside the chat: not ours either
  const outside = document.createElement('p')
  outside.textContent = 'elsewhere'
  document.body.append(outside)
  select(outside)
  expect(fireEvent.contextMenu(chat, { clientX: 20, clientY: 30 })).toBe(true)
  expect(screen.queryByRole('menu')).toBeNull()
  outside.remove()

  // a collapsed selection inside the chat: nothing to copy
  const reply = chat.querySelector('.msg.agent') as HTMLElement
  window.getSelection()!.collapse(reply, 0)
  expect(fireEvent.contextMenu(chat, { clientX: 20, clientY: 30 })).toBe(true)
  expect(screen.queryByRole('menu')).toBeNull()

  // a real selection inside the chat
  select(reply)
  expect(fireEvent.contextMenu(chat, { clientX: 20, clientY: 30 })).toBe(false)
  const menu = screen.getByRole('menu', { name: 'Selection actions' })
  expect(
    within(menu)
      .getAllByRole('menuitem')
      .map((i) => i.textContent)
  ).toEqual(['Reply', 'Copy'])
})

test('the menu Copy copies the selected plain text', async () => {
  const writeText = stubClipboard()
  const { chat } = await renderChat()
  const reply = chat.querySelector('.msg.agent .markdown') as HTMLElement
  select(reply)
  const wanted = window.getSelection()!.toString()
  expect(wanted).toContain('bold')
  fireEvent.contextMenu(chat, { clientX: 20, clientY: 30 })
  await userEvent.click(screen.getByRole('menuitem', { name: 'Copy' }))
  expect(writeText).toHaveBeenCalledWith(wanted)
  expect(screen.queryByRole('menu')).toBeNull()
  expect(await screen.findByText('Copied')).toBeInTheDocument()
})

test('context menu runs a plugin item with the selected text', async () => {
  const { plugin, item } = spied()
  const { chat } = await renderChat([plugin], [info(plugin)])
  select(chat.querySelector('.msg.agent .markdown')!)
  const wanted = window.getSelection()!.toString()
  fireEvent.contextMenu(chat, { clientX: 20, clientY: 30 })
  const menu = screen.getByRole('menu')
  expect(
    within(menu)
      .getAllByRole('menuitem')
      .map((i) => i.textContent)
  ).toEqual(['Reply', 'Copy', 'Fake selection'])
  expect(within(menu).getByTestId('fake-selectionMenuItems')).toBeInTheDocument()
  await userEvent.click(within(menu).getByRole('menuitem', { name: 'Fake selection' }))
  expect(item).toHaveBeenCalledWith({ sessionId: 's1', text: wanted })
  expect(screen.queryByRole('menu')).toBeNull()
})

test('a plugin menu item that throws closes the menu and keeps the app alive', async () => {
  const err = vi.spyOn(console, 'error').mockImplementation(() => {})
  const { plugin, item } = spied()
  item.mockImplementation(() => {
    throw new Error('boom')
  })
  const { chat } = await renderChat([plugin], [info(plugin)])
  select(chat.querySelector('.msg.agent')!)
  fireEvent.contextMenu(chat, { clientX: 20, clientY: 30 })
  await userEvent.click(screen.getByRole('menuitem', { name: 'Fake selection' }))
  expect(screen.queryByRole('menu')).toBeNull()
  expect(err.mock.calls.some((c) => String(c[0]).includes('fake'))).toBe(true)
})

test('menu closes on Escape and returns focus', async () => {
  const { chat } = await renderChat()
  const copyButton = screen.getByRole('button', { name: 'Copy' })
  copyButton.focus()
  select(chat.querySelector('.msg.agent')!)
  fireEvent.contextMenu(chat, { clientX: 20, clientY: 30 })
  // the first item (Reply, as the selection is in an agent reply) has the focus
  expect(screen.getByRole('menuitem', { name: 'Reply' })).toHaveFocus()
  await userEvent.keyboard('{Escape}')
  expect(screen.queryByRole('menu')).toBeNull()
  expect(copyButton).toHaveFocus()
})

test('menu keys: arrows move between items (wrapping) and Enter runs the focused one', async () => {
  const { plugin, item } = spied()
  const { chat } = await renderChat([plugin], [info(plugin)])
  select(chat.querySelector('.msg.agent')!)
  fireEvent.contextMenu(chat, { clientX: 20, clientY: 30 })
  const [reply, copy, fake] = screen.getAllByRole('menuitem')
  expect(reply).toHaveFocus()
  await userEvent.keyboard('{ArrowDown}')
  expect(copy).toHaveFocus()
  await userEvent.keyboard('{ArrowDown}')
  expect(fake).toHaveFocus()
  await userEvent.keyboard('{ArrowDown}')
  expect(reply).toHaveFocus()
  await userEvent.keyboard('{ArrowUp}')
  expect(fake).toHaveFocus()
  await userEvent.keyboard('{Enter}')
  expect(item).toHaveBeenCalledTimes(1)
  expect(screen.queryByRole('menu')).toBeNull()
})

test('menu closes on an outside click and on scroll', async () => {
  const { chat } = await renderChat()
  const reply = chat.querySelector('.msg.agent') as HTMLElement
  select(reply)
  fireEvent.contextMenu(chat, { clientX: 20, clientY: 30 })
  expect(screen.getByRole('menu')).toBeInTheDocument()
  // a press inside the menu does not close it by itself
  fireEvent.mouseDown(screen.getByRole('menu'))
  expect(screen.getByRole('menu')).toBeInTheDocument()
  fireEvent.mouseDown(document.body)
  expect(screen.queryByRole('menu')).toBeNull()

  select(reply)
  fireEvent.contextMenu(chat, { clientX: 20, clientY: 30 })
  expect(screen.getByRole('menu')).toBeInTheDocument()
  fireEvent.scroll(chat)
  expect(screen.queryByRole('menu')).toBeNull()
})

test('a second right-click moves the menu instead of stacking another', async () => {
  const { chat } = await renderChat()
  const reply = chat.querySelector('.msg.agent') as HTMLElement
  select(reply)
  fireEvent.contextMenu(chat, { clientX: 20, clientY: 30 })
  select(reply) // moving focus into the menu cleared jsdom's selection; a browser keeps it
  fireEvent.contextMenu(chat, { clientX: 60, clientY: 80 })
  const menus = screen.getAllByRole('menu')
  expect(menus).toHaveLength(1)
  expect(menus[0].style.left).toBe('60px')
  expect(menus[0].style.top).toBe('80px')
})

test('the menu stays inside the viewport', async () => {
  const w = window.innerWidth
  const h = window.innerHeight
  Object.assign(window, { innerWidth: 400, innerHeight: 300 })
  try {
    const { chat } = await renderChat()
    select(chat.querySelector('.msg.agent')!)
    fireEvent.contextMenu(chat, { clientX: 398, clientY: 298 })
    const menu = screen.getByRole('menu')
    const left = parseFloat(menu.style.left)
    const top = parseFloat(menu.style.top)
    expect(left).toBeLessThan(398)
    expect(top).toBeLessThan(298)
    expect(left).toBeGreaterThanOrEqual(0)
    expect(top).toBeGreaterThanOrEqual(0)
  } finally {
    Object.assign(window, { innerWidth: w, innerHeight: h })
  }
})

test('closing the menu leaves no document listeners behind', async () => {
  const add = vi.spyOn(document, 'addEventListener')
  const remove = vi.spyOn(document, 'removeEventListener')
  const addW = vi.spyOn(window, 'addEventListener')
  const removeW = vi.spyOn(window, 'removeEventListener')
  const { chat } = await renderChat()
  select(chat.querySelector('.msg.agent')!)
  fireEvent.contextMenu(chat, { clientX: 20, clientY: 30 })
  await userEvent.keyboard('{Escape}')
  const net = (a: Mock, r: Mock, types: string[]): number =>
    a.mock.calls.filter((c) => types.includes(c[0])).length -
    r.mock.calls.filter((c) => types.includes(c[0])).length
  const types = ['mousedown', 'keydown', 'scroll', 'resize', 'blur']
  expect(net(add, remove, types)).toBe(0)
  expect(net(addW, removeW, types)).toBe(0)
})

test('ContextMenu is reusable on its own', async () => {
  const run = vi.fn()
  const onClose = vi.fn()
  render(
    <ContextMenu
      items={[{ id: 'a', label: 'Alpha', icon: <i data-testid="ic" />, run }]}
      position={{ x: 5, y: 6 }}
      onClose={onClose}
      label="Things"
    />
  )
  const menu = screen.getByRole('menu', { name: 'Things' })
  expect(within(menu).getByTestId('ic')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('menuitem', { name: 'Alpha' }))
  expect(run).toHaveBeenCalledTimes(1)
  expect(onClose).toHaveBeenCalled()
})

// --- Files card file menu (Task 9) ---

const FILE = 'E:\\proj\\src\\app.ts'

function filesView(): SessionView {
  return applyUpdate(emptyView('s1'), {
    sessionUpdate: 'tool_call',
    toolCallId: 't1',
    title: 'Edit app.ts',
    kind: 'edit',
    status: 'completed',
    locations: [{ path: FILE }]
  })
}

test('file row menu has reveal and plugin items', async () => {
  const fileRun = vi.fn()
  const plugin: RendererPlugin = {
    ...fakeRenderer,
    slots: {
      ...fakeRenderer.slots,
      fileMenuItems: [{ ...fakeRenderer.slots.fileMenuItems![0], run: fileRun }]
    }
  }
  const api = fakeApi()
  api.pluginList.mockResolvedValue([info(plugin)])
  render(
    <PluginProvider api={api} plugins={[plugin]} activeSession={() => null} openSettings={() => {}}>
      <FilesCard view={filesView()} sessionId="s1" api={api} />
    </PluginProvider>
  )
  await act(async () => {})
  const more = screen.getByRole('button', { name: 'File actions: app.ts' })
  expect(more).toHaveAttribute('aria-haspopup', 'menu')
  await userEvent.click(more)
  const menu = screen.getByRole('menu')
  expect(
    within(menu)
      .getAllByRole('menuitem')
      .map((i) => i.textContent)
  ).toEqual(['Show in file manager', 'Copy path', 'Fake file'])
  expect(within(menu).getByTestId('fake-fileMenuItems')).toBeInTheDocument()
  await userEvent.click(within(menu).getByRole('menuitem', { name: 'Show in file manager' }))
  expect(api.explorePath).toHaveBeenCalledWith('s1', FILE)
  expect(screen.queryByRole('menu')).toBeNull()
  await userEvent.click(more)
  await userEvent.click(screen.getByRole('menuitem', { name: 'Fake file' }))
  expect(fileRun).toHaveBeenCalledWith({ sessionId: 's1', path: FILE })
})

test('file row menu without plugins offers reveal and copy path', async () => {
  const api = fakeApi()
  api.pluginList.mockResolvedValue([])
  render(
    <PluginProvider api={api} plugins={[]} activeSession={() => null} openSettings={() => {}}>
      <FilesCard view={filesView()} sessionId="s1" api={api} />
    </PluginProvider>
  )
  await act(async () => {})
  await userEvent.click(screen.getByRole('button', { name: 'File actions: app.ts' }))
  expect(
    within(screen.getByRole('menu'))
      .getAllByRole('menuitem')
      .map((i) => i.textContent)
  ).toEqual(['Show in file manager', 'Copy path'])
})

// --- Plugin tool cards (Task 11) ---

function toolView(name: string, rawInput: unknown): SessionView {
  const v = emptyView('s1')
  const item = {
    type: 'tool' as const,
    id: 't1',
    name,
    kind: 'other' as const,
    status: 'completed' as const,
    title: `Run ${name}`,
    paths: [],
    diffs: [],
    rawInput
  }
  return { ...v, items: [item] }
}

async function renderToolChat(
  view: SessionView,
  plugin: RendererPlugin,
  infos: PluginInfo[],
  mode: 'normal' | 'verbose' = 'normal'
): Promise<void> {
  const api = fakeApi()
  api.pluginList.mockResolvedValue(infos)
  render(
    <PluginProvider api={api} plugins={[plugin]} activeSession={() => null} openSettings={() => {}}>
      <Chat view={view} mode={mode} api={api} />
    </PluginProvider>
  )
  await act(async () => {})
}

test('plugin tool cards show in normal view', async () => {
  await renderToolChat(toolView('mcp_agyhost_fake_note', { text: 'hi' }), fakeRenderer, [
    info(fakeRenderer)
  ])
  expect(screen.getByTestId('fake-toolCards')).toBeInTheDocument()
  expect(screen.queryByText('Run mcp_agyhost_fake_note')).toBeNull()
})

test('card gets args without toolSummary', async () => {
  const card = vi.fn<
    (p: { args: Record<string, unknown>; sessionId: string }) => React.JSX.Element
  >(() => <div data-testid="spy-card" />)
  const plugin: RendererPlugin = {
    ...fakeRenderer,
    slots: { ...fakeRenderer.slots, toolCards: { note: card } }
  }
  await renderToolChat(
    toolView('mcp_agyhost_fake_note', { text: 'hi', toolSummary: 'Writing a note' }),
    plugin,
    [info(plugin)]
  )
  expect(screen.getByTestId('spy-card')).toBeInTheDocument()
  const props = card.mock.calls.at(-1)![0]
  expect(props.args).toEqual({ text: 'hi' })
  expect(props.sessionId).toBe('s1')
})

test('a card with non-object input gets empty args', async () => {
  const card = vi.fn<(p: { args: Record<string, unknown> }) => React.JSX.Element>(() => (
    <div data-testid="spy-card" />
  ))
  const plugin: RendererPlugin = {
    ...fakeRenderer,
    slots: { ...fakeRenderer.slots, toolCards: { note: card } }
  }
  await renderToolChat(toolView('mcp_agyhost_fake_note', ['x']), plugin, [info(plugin)])
  expect(card.mock.calls.at(-1)![0].args).toEqual({})
})

test('disabled plugin tool falls back to a tool row', async () => {
  await renderToolChat(toolView('mcp_agyhost_fake_note', { text: 'hi' }), fakeRenderer, [
    info(fakeRenderer, { enabled: false })
  ])
  expect(screen.queryByTestId('fake-toolCards')).toBeNull()
  expect(document.querySelector('.chat')!.textContent).toMatch(/note/i)
})

test('built-in host tools stay hidden in normal view', async () => {
  for (const name of [
    'mcp_agyhost_update_plan',
    'mcp_agyhost_wrap_up',
    'mcp_agyhost_ask_choices'
  ]) {
    const { unmount } = render(<Chat view={toolView(name, {})} mode="normal" api={fakeApi()} />)
    expect(document.querySelector('.chat .column')!.textContent).not.toContain(name)
    unmount()
  }
})
