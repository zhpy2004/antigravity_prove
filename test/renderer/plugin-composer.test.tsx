import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Composer } from '../../src/renderer/src/components/Composer'
import { Welcome } from '../../src/renderer/src/components/Welcome'
import { Chat } from '../../src/renderer/src/components/Chat'
import { PluginProvider, usePlugins } from '../../src/renderer/src/plugins/PluginProvider'
import {
  addReference,
  clearReferences,
  getReferences
} from '../../src/renderer/src/plugins/references-store'
import type { PluginInfo, SessionFeatureInfo } from '../../src/shared/plugin-api'
import type { RendererPlugin } from '../../src/renderer/src/plugins/api'
import type { SessionView } from '../../src/shared/types'
import { applyUpdate, emptyView } from '../../src/shared/transcript'
import { fakeRenderer } from '../fixtures/plugins/fake.renderer'
import { fakeApi, fx, turn1View } from './helpers'

const OPTIONS = fx('session-new.json').configOptions

const info = (p: RendererPlugin, over: Partial<PluginInfo> = {}): PluginInfo => ({
  ...p.manifest,
  enabled: true,
  ...over
})

const FEATURE: SessionFeatureInfo = {
  key: 'fake.notes',
  pluginId: 'fake',
  featureId: 'notes',
  label: { zh: '笔记', en: 'Notes' },
  on: false
}

afterEach(() => {
  clearReferences('s1')
  localStorage.clear()
})

type Api = ReturnType<typeof fakeApi>

async function renderComposer(
  api: Api = fakeApi(),
  view: SessionView = turn1View(),
  infos: PluginInfo[] = [info(fakeRenderer)]
): Promise<Api> {
  api.pluginList.mockResolvedValue(infos)
  render(
    <PluginProvider
      api={api}
      plugins={[fakeRenderer]}
      activeSession={() => null}
      openSettings={() => {}}
    >
      <Composer view={view} sessionId="s1" api={api} queue={[]} />
    </PluginProvider>
  )
  await act(async () => {})
  return api
}

test('plugin banners render above the input', async () => {
  await renderComposer()
  const banner = screen.getByTestId('fake-composerBanners')
  const box = screen.getByRole('textbox', { name: 'Message' })
  expect(banner.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
})

test('a reference becomes a chip and is sent as a block', async () => {
  const api = await renderComposer()
  act(() => addReference('s1', { tag: 'fake-note', label: 'notes.md', text: 'abcdef' }))
  expect(screen.getByText('notes.md · 6 chars')).toBeInTheDocument()
  await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), 'look{Enter}')
  await waitFor(() => expect(api.send).toHaveBeenCalled())
  const sent = api.send.mock.calls[0][1] as string
  expect(sent.startsWith('<fake-note label="notes.md">\nabcdef\n</fake-note>\n\nlook')).toBe(true)
  await waitFor(() => expect(getReferences('s1')).toEqual([]))
  expect(screen.queryByText('notes.md · 6 chars')).toBeNull()
})

test('a reference may say how many characters its chip counts', async () => {
  const api = await renderComposer()
  // A note the plugin put in front of the pasted text is sent but not counted.
  act(() =>
    addReference('s1', { tag: 'fake-note', label: 'pasted', text: 'Note.\n\nabcdef', chars: 6 })
  )
  expect(screen.getByText('pasted · 6 chars')).toBeInTheDocument()
  // A bad count falls back to the text length.
  act(() => addReference('s1', { tag: 'fake-note', label: 'bad', text: 'abc', chars: -1 }))
  expect(screen.getByText('bad · 3 chars')).toBeInTheDocument()
  await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), 'look{Enter}')
  await waitFor(() => expect(api.send).toHaveBeenCalled())
  const sent = api.send.mock.calls[0][1] as string
  expect(sent.startsWith('<fake-note label="pasted">\nNote.\n\nabcdef\n</fake-note>')).toBe(true)
})

test('a reference alone can be sent, and a chip can be removed', async () => {
  const api = await renderComposer()
  act(() => {
    addReference('s1', { tag: 'fake-note', label: 'a', text: 'x' })
    addReference('s1', { tag: 'fake-note', label: 'b', text: 'y' })
  })
  await userEvent.click(screen.getByRole('button', { name: 'Remove reference: a' }))
  expect(getReferences('s1').map((r) => r.label)).toEqual(['b'])
  await userEvent.click(screen.getByRole('button', { name: 'Send' }))
  await waitFor(() =>
    expect(api.send).toHaveBeenCalledWith('s1', '<fake-note label="b">\ny\n</fake-note>\n\n')
  )
})

test('references stay when sending fails', async () => {
  const api = fakeApi()
  api.send.mockRejectedValue(new Error('nope'))
  await renderComposer(api)
  act(() => addReference('s1', { tag: 'fake-note', label: 'keep', text: 'me' }))
  await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), 'go{Enter}')
  expect(await screen.findByRole('alert')).toHaveTextContent('nope')
  expect(getReferences('s1').map((r) => r.label)).toEqual(['keep'])
  expect(screen.getByText('keep · 2 chars')).toBeInTheDocument()
})

test('skills group toggles a session feature', async () => {
  const api = fakeApi()
  api.sessionFeatures.mockResolvedValue([FEATURE])
  await renderComposer(api)
  expect(api.sessionFeatures).toHaveBeenCalledWith('s1')
  await userEvent.click(screen.getByRole('button', { name: 'Permission mode' }))
  const group = screen.getByRole('group', { name: 'Desktop plugin features' })
  const toggle = within(group).getByRole('menuitemcheckbox', { name: /Notes/ })
  expect(toggle).toHaveAttribute('aria-checked', 'false')
  await userEvent.click(toggle)
  expect(api.setSessionFeature).toHaveBeenCalledWith('s1', 'fake.notes', true)
})

test('no skills group without features', async () => {
  await renderComposer()
  await userEvent.click(screen.getByRole('button', { name: 'Permission mode' }))
  expect(screen.queryByRole('group', { name: 'Desktop plugin features' })).toBeNull()
})

test('deferred toggle shows a toast', async () => {
  const api = fakeApi()
  api.sessionFeatures.mockResolvedValue([FEATURE])
  api.setSessionFeature.mockResolvedValue('deferred')
  await renderComposer(api)
  await userEvent.click(screen.getByRole('button', { name: 'Permission mode' }))
  await userEvent.click(screen.getByRole('menuitemcheckbox', { name: /Notes/ }))
  expect(await screen.findByText('Takes effect after this turn')).toBeInTheDocument()
})

test('applying shows a status line', async () => {
  await renderComposer(fakeApi(), { ...turn1View(), applying: true })
  expect(screen.getByText('Applying settings…')).toHaveAttribute('role', 'status')
})

test('welcome passes chosen features to newSession', async () => {
  const api = fakeApi()
  api.pluginList.mockResolvedValue([info(fakeRenderer)])
  api.sessionFeatures.mockResolvedValue([FEATURE, { ...FEATURE, key: 'fake.other', on: true }])
  api.newSession.mockResolvedValue({ sessionId: 'n1', configOptions: OPTIONS })
  localStorage.setItem('welcome.lastFolder', 'C:\\proj')
  render(
    <PluginProvider
      api={api}
      plugins={[fakeRenderer]}
      activeSession={() => null}
      openSettings={() => {}}
    >
      <Welcome api={api} onCreated={vi.fn()} configOptions={OPTIONS} />
    </PluginProvider>
  )
  await act(async () => {})
  expect(api.sessionFeatures).toHaveBeenCalledWith(null)
  await userEvent.click(screen.getByRole('button', { name: 'Permission mode' }))
  const toggles = screen.getAllByRole('menuitemcheckbox', { name: /Notes/ })
  await userEvent.click(toggles[0])
  expect(api.setSessionFeature).not.toHaveBeenCalled()
  await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), 'go{Enter}')
  await waitFor(() =>
    expect(api.newSession).toHaveBeenCalledWith('C:\\proj', {
      'fake.notes': true,
      'fake.other': true
    })
  )
})

function userView(text: string): SessionView {
  return applyUpdate(emptyView('s1'), {
    sessionUpdate: 'user_message_chunk',
    content: { type: 'text', text }
  })
}

const BLOCK = '<fake-note label="notes.md">\nremember this\n</fake-note>\n\nthe question'

test('user message renders plugin blocks via the plugin', async () => {
  const api = fakeApi()
  api.pluginList.mockResolvedValue([info(fakeRenderer)])
  render(
    <PluginProvider
      api={api}
      plugins={[fakeRenderer]}
      activeSession={() => null}
      openSettings={() => {}}
    >
      <Chat view={userView(BLOCK)} mode="normal" api={api} />
    </PluginProvider>
  )
  await act(async () => {})
  expect(screen.getByTestId('fake-promptBlocks')).toHaveTextContent('notes.md: remember this')
  const msg = document.querySelector('.msg.user') as HTMLElement
  expect(msg).toHaveTextContent('the question')
  expect(msg.textContent).not.toContain('<fake-note')
})

test('blocks of a disabled plugin stay as text', async () => {
  const api = fakeApi()
  api.pluginList.mockResolvedValue([info(fakeRenderer, { enabled: false })])
  render(
    <PluginProvider
      api={api}
      plugins={[fakeRenderer]}
      activeSession={() => null}
      openSettings={() => {}}
    >
      <Chat view={userView(BLOCK)} mode="normal" api={api} />
    </PluginProvider>
  )
  await act(async () => {})
  expect(screen.queryByTestId('fake-promptBlocks')).toBeNull()
  expect(document.querySelector('.msg.user')!.textContent).toContain('<fake-note label=')
})

test('a plugin can only add references with its own tag prefix', async () => {
  const api = fakeApi()
  api.pluginList.mockResolvedValue([info(fakeRenderer)])
  let host: ReturnType<ReturnType<typeof usePlugins>['hostFor']> | null = null
  function Grab(): null {
    host = usePlugins().hostFor('fake')
    return null
  }
  render(
    <PluginProvider
      api={api}
      plugins={[fakeRenderer]}
      activeSession={() => null}
      openSettings={() => {}}
    >
      <Grab />
    </PluginProvider>
  )
  await act(async () => {})
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  act(() => host!.addReference('s1', { tag: 'other-note', label: 'x', text: 'y' }))
  expect(getReferences('s1')).toEqual([])
  expect(warn).toHaveBeenCalled()
  act(() => host!.addReference('s1', { tag: 'fake-note', label: 'x', text: 'y' }))
  expect(getReferences('s1')).toEqual([{ tag: 'fake-note', label: 'x', text: 'y' }])
  warn.mockRestore()
})
