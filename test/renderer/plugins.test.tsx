import { useEffect, useRef } from 'react'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import type { HostBroadcast } from '../../src/shared/ipc-contract'
import type { PluginInfo } from '../../src/shared/plugin-api'
import type { RendererHost, RendererPlugin } from '../../src/renderer/src/plugins/api'
import {
  PluginProvider,
  SlotBoundary,
  useToast,
  usePlugins
} from '../../src/renderer/src/plugins/PluginProvider'
import App from '../../src/renderer/src/App'
import { fakeApi } from './helpers'
import { fakeRenderer, throwingRenderer } from '../fixtures/plugins/fake.renderer'

// The build-time registry is empty; tests fill it to drive the real App.
const registry = vi.hoisted(() => ({ plugins: [] as RendererPlugin[] }))
vi.mock('@plugins/renderer', () => ({
  get rendererPlugins() {
    return registry.plugins
  }
}))

const fakeInfo = (over: Partial<PluginInfo> = {}): PluginInfo => ({
  ...fakeRenderer.manifest,
  enabled: true,
  ...over
})
const badInfo = (over: Partial<PluginInfo> = {}): PluginInfo => ({
  ...throwingRenderer.manifest,
  enabled: true,
  ...over
})

/** Captures the host broadcast listener so a test can push events. */
function withHostBus(api: ReturnType<typeof fakeApi>): { emit: (e: HostBroadcast) => void } {
  const listeners: ((e: HostBroadcast) => void)[] = []
  api.onHost.mockImplementation((cb: (e: HostBroadcast) => void) => {
    listeners.push(cb)
    return () => listeners.splice(listeners.indexOf(cb), 1)
  })
  return { emit: (e) => act(() => listeners.forEach((l) => l(e))) }
}

/** Hands the plugin's host to the test (after render, so the component stays pure). */
function Grab({ onHost, id = 'fake' }: { onHost: (h: RendererHost) => void; id?: string }): null {
  const host = usePlugins().hostFor(id)
  useEffect(() => {
    onHost(host)
  })
  return null
}

/** Renders each enabled plugin's title-bar components, each inside its own slot boundary. */
function Probe(): React.JSX.Element {
  const { enabled } = usePlugins()
  return (
    <div data-testid="probe">
      {enabled.map((p) => (
        <span key={p.manifest.id} data-testid={`enabled-${p.manifest.id}`}>
          {(p.slots.titlebarItems ?? []).map((C, i) => (
            <SlotBoundary key={i} pluginId={p.manifest.id}>
              <C host={{} as RendererHost} />
            </SlotBoundary>
          ))}
        </span>
      ))}
    </div>
  )
}

function renderProvider(
  api: ReturnType<typeof fakeApi>,
  plugins: RendererPlugin[],
  children: React.ReactNode = <Probe />,
  extra: { openSettings?: () => void } = {}
): void {
  render(
    <PluginProvider
      api={api}
      plugins={plugins}
      activeSession={() => ({ sessionId: 's1', cwd: 'C:\\w' })}
      openSettings={extra.openSettings ?? (() => {})}
    >
      {children}
    </PluginProvider>
  )
}

async function openPluginsSettings(): Promise<void> {
  await userEvent.click(screen.getByRole('button', { name: 'Settings' }))
  await userEvent.click(screen.getByRole('tab', { name: 'Extensions' }))
  await userEvent.click(screen.getByRole('tab', { name: 'Plugins' }))
}

beforeEach(() => {
  registry.plugins = []
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

test('settings shows empty state without plugins', async () => {
  render(<App api={fakeApi()} />)
  await openPluginsSettings()
  expect(screen.getByText('No plugins installed')).toBeInTheDocument()
  expect(screen.getByText(/docs\/plugins\.md/)).toBeInTheDocument()
  expect(screen.queryByRole('switch')).toBeNull()
})

test('the Extensions section sits between agy settings and About', async () => {
  render(<App api={fakeApi()} />)
  await userEvent.click(screen.getByRole('button', { name: 'Settings' }))
  const tabs = within(screen.getByRole('tablist', { name: 'Settings' })).getAllByRole('tab')
  expect(tabs.map((t) => t.textContent)).toEqual([
    'General',
    'Account',
    'Usage',
    'agy settings',
    'Extensions',
    'About'
  ])
})

test('settings lists a plugin with its toggle and section', async () => {
  registry.plugins = [fakeRenderer]
  const api = fakeApi()
  api.pluginList.mockResolvedValue([fakeInfo({ private: true })])
  render(<App api={api} />)
  await openPluginsSettings()
  const toggle = await screen.findByRole('switch', { name: 'Fake' })
  expect(toggle).toBeChecked()
  // drawn as a toggle switch after its "Enabled" text, like the other settings
  expect(toggle).toHaveClass('switch')
  expect(toggle.parentElement?.lastElementChild).toBe(toggle)
  expect(screen.getByText('For tests only')).toBeInTheDocument()
  expect(screen.getByText('Private')).toBeInTheDocument()
  expect(screen.getByText('v0.0.0')).toBeInTheDocument()
  expect(screen.getByTestId('fake-settingsSection')).toBeInTheDocument()
  await userEvent.click(toggle)
  expect(api.setPluginEnabled).toHaveBeenCalledWith('fake', false)
})

test('the toggle is keyboard operable', async () => {
  registry.plugins = [fakeRenderer]
  const api = fakeApi()
  api.pluginList.mockResolvedValue([fakeInfo()])
  render(<App api={api} />)
  await openPluginsSettings()
  const toggle = await screen.findByRole('switch', { name: 'Fake' })
  toggle.focus()
  await userEvent.keyboard(' ')
  expect(api.setPluginEnabled).toHaveBeenCalledWith('fake', false)
})

test('a failed plugin shows its error and can still be switched off', async () => {
  registry.plugins = [fakeRenderer]
  const api = fakeApi()
  api.pluginList.mockResolvedValue([fakeInfo({ failed: 'activate exploded' })])
  render(<App api={api} />)
  await openPluginsSettings()
  expect(await screen.findByText(/activate exploded/)).toBeInTheDocument()
  expect(screen.queryByTestId('fake-settingsSection')).toBeNull()
  await userEvent.click(screen.getByRole('switch', { name: 'Fake' }))
  expect(api.setPluginEnabled).toHaveBeenCalledWith('fake', false)
})

test('disabled plugin renders no slots', async () => {
  registry.plugins = [fakeRenderer]
  const api = fakeApi()
  api.pluginList.mockResolvedValue([fakeInfo({ enabled: false })])
  // slots: nothing is enabled
  renderProvider(api, [fakeRenderer])
  await act(async () => {})
  expect(screen.queryByTestId('enabled-fake')).toBeNull()
  expect(screen.queryByTestId('fake-titlebarItems')).toBeNull()
})

test('disabled plugin settings section is greyed out and inert', async () => {
  registry.plugins = [fakeRenderer]
  const api = fakeApi()
  api.pluginList.mockResolvedValue([fakeInfo({ enabled: false })])
  render(<App api={api} />)
  await openPluginsSettings()
  const section = await screen.findByTestId('fake-settingsSection')
  const body = section.closest('.plugin-body')
  expect(body).toHaveAttribute('inert')
  expect(body).toHaveClass('off')
  expect(screen.getByRole('switch', { name: 'Fake' })).not.toBeChecked()
})

test('enabled plugins render their slots; a plugin missing from the list is not enabled', async () => {
  const api = fakeApi()
  api.pluginList.mockResolvedValue([fakeInfo()])
  renderProvider(api, [fakeRenderer, throwingRenderer])
  expect(await screen.findByTestId('fake-titlebarItems')).toBeInTheDocument()
  expect(screen.queryByTestId('enabled-bad')).toBeNull()
})

test('a failed plugin is not enabled', async () => {
  const api = fakeApi()
  api.pluginList.mockResolvedValue([fakeInfo({ failed: 'nope' })])
  renderProvider(api, [fakeRenderer])
  await act(async () => {})
  expect(screen.queryByTestId('enabled-fake')).toBeNull()
})

test('a throwing slot hides itself', async () => {
  const err = vi.spyOn(console, 'error').mockImplementation(() => {})
  const api = fakeApi()
  api.pluginList.mockResolvedValue([badInfo(), fakeInfo()])
  renderProvider(api, [throwingRenderer, fakeRenderer])
  // the sibling plugin's slot still renders; the app did not crash
  expect(await screen.findByTestId('fake-titlebarItems')).toBeInTheDocument()
  expect(screen.getByTestId('enabled-bad')).toBeEmptyDOMElement()
  expect(err.mock.calls.some((c) => String(c[0]).includes('bad'))).toBe(true)
})

test('a throwing slot does not take the App down', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const bad: RendererPlugin = {
    ...throwingRenderer,
    slots: {
      settingsSection: () => {
        throw new Error('settings exploded')
      }
    }
  }
  registry.plugins = [bad]
  const api = fakeApi()
  api.pluginList.mockResolvedValue([badInfo()])
  render(<App api={api} />)
  await openPluginsSettings()
  expect(await screen.findByRole('switch', { name: 'Bad' })).toBeInTheDocument()
  expect(screen.getByRole('tablist', { name: 'Settings' })).toBeInTheDocument()
})

test('plugin events reach only their plugin', async () => {
  const api = fakeApi()
  const bus = withHostBus(api)
  api.pluginList.mockResolvedValue([fakeInfo(), badInfo()])
  const got: Record<string, [string, unknown][]> = { fake: [], bad: [] }
  function Listener({ id }: { id: string }): null {
    const { hostFor, enabled } = usePlugins()
    const on = enabled.some((p) => p.manifest.id === id)
    const host = hostFor(id)
    // subscribe once the plugin is enabled, like a slot component would
    useEffectOnce(on, () => host.onEvent((e, d) => got[id].push([e, d])))
    return null
  }
  renderProvider(
    api,
    [fakeRenderer, throwingRenderer],
    <>
      <Listener id="fake" />
      <Listener id="bad" />
    </>
  )
  await act(async () => {})
  bus.emit({ type: 'plugin', pluginId: 'fake', event: 'ping', data: { n: 1 } })
  expect(got.fake).toEqual([['ping', { n: 1 }]])
  expect(got.bad).toEqual([])
  bus.emit({ type: 'plugin', pluginId: 'other', event: 'ping' })
  expect(got.fake).toHaveLength(1)
  expect(got.bad).toHaveLength(0)
})

test('an unsubscribed listener gets nothing more', async () => {
  const api = fakeApi()
  const bus = withHostBus(api)
  api.pluginList.mockResolvedValue([fakeInfo()])
  const cb = vi.fn()
  let host!: RendererHost
  renderProvider(api, [fakeRenderer], <Grab onHost={(h) => (host = h)} />)
  await act(async () => {})
  const off = host.onEvent(cb)
  bus.emit({ type: 'plugin', pluginId: 'fake', event: 'a' })
  off()
  bus.emit({ type: 'plugin', pluginId: 'fake', event: 'b' })
  expect(cb.mock.calls.map((c) => c[0])).toEqual(['a'])
})

test('a plugins broadcast re-reads the list', async () => {
  const api = fakeApi()
  const bus = withHostBus(api)
  api.pluginList.mockResolvedValue([fakeInfo()])
  renderProvider(api, [fakeRenderer])
  expect(await screen.findByTestId('fake-titlebarItems')).toBeInTheDocument()
  expect(api.pluginList).toHaveBeenCalledTimes(1)
  api.pluginList.mockResolvedValue([fakeInfo({ enabled: false })])
  bus.emit({ type: 'plugins' })
  await act(async () => {})
  expect(api.pluginList).toHaveBeenCalledTimes(2)
  expect(screen.queryByTestId('fake-titlebarItems')).toBeNull()
})

test('a failing pluginList leaves no plugins enabled and does not reject', async () => {
  const err = vi.spyOn(console, 'error').mockImplementation(() => {})
  const api = fakeApi()
  api.pluginList.mockRejectedValue(new Error('ipc down'))
  renderProvider(api, [fakeRenderer])
  await act(async () => {})
  expect(screen.queryByTestId('enabled-fake')).toBeNull()
  expect(err).toHaveBeenCalled()
})

test('a plugin that is switched off gets an inert host', async () => {
  const api = fakeApi()
  const bus = withHostBus(api)
  api.pluginList.mockResolvedValue([fakeInfo()])
  let host!: RendererHost
  renderProvider(api, [fakeRenderer], <Grab onHost={(h) => (host = h)} />)
  await act(async () => {})
  await expect(host.call('echo', 1)).resolves.toBeUndefined()
  expect(api.pluginCall).toHaveBeenCalledWith('fake', 'echo', 1)
  const cb = vi.fn()
  host.onEvent(cb)
  api.pluginList.mockResolvedValue([fakeInfo({ enabled: false })])
  bus.emit({ type: 'plugins' })
  await act(async () => {})
  api.pluginCall.mockClear()
  await expect(host.call('echo', 2)).rejects.toThrow(/fake/)
  await expect(host.send('s1', 'hi')).rejects.toThrow(/fake/)
  expect(api.pluginCall).not.toHaveBeenCalled()
  expect(api.send).not.toHaveBeenCalled()
  bus.emit({ type: 'plugin', pluginId: 'fake', event: 'late' })
  expect(cb).not.toHaveBeenCalled()
  expect(host.activeSession()).toBeNull()
})

test('the host forwards calls, sends, and the active session', async () => {
  const api = fakeApi()
  api.pluginList.mockResolvedValue([fakeInfo()])
  api.pluginCall.mockResolvedValue(42)
  let host!: RendererHost
  renderProvider(api, [fakeRenderer], <Grab onHost={(h) => (host = h)} />)
  await act(async () => {})
  expect(host.pluginId).toBe('fake')
  expect(host.lang).toBe('en')
  await expect(host.call('echo', 'a', 'b')).resolves.toBe(42)
  expect(api.pluginCall).toHaveBeenCalledWith('fake', 'echo', 'a', 'b')
  await expect(host.send('s1', 'hello')).resolves.toBe('sent')
  expect(api.send).toHaveBeenCalledWith('s1', 'hello')
  await host.revealPath('C:\\x')
  expect(api.revealPath).toHaveBeenCalledWith('C:\\x')
  expect(host.activeSession()).toEqual({ sessionId: 's1', cwd: 'C:\\w' })
})

test('hostFor returns the same host object across renders and plugin list changes', async () => {
  const api = fakeApi()
  const bus = withHostBus(api)
  api.pluginList.mockResolvedValue([fakeInfo()])
  const hosts: RendererHost[] = []
  renderProvider(api, [fakeRenderer], <Grab onHost={(h) => hosts.push(h)} />)
  await act(async () => {})
  bus.emit({ type: 'plugins' })
  await act(async () => {})
  expect(hosts.length).toBeGreaterThan(1)
  expect(new Set(hosts).size).toBe(1)
})

test('a slot that mounts when its plugin becomes enabled can use its host straight away', async () => {
  const api = fakeApi()
  api.pluginList.mockResolvedValue([fakeInfo()])
  api.pluginCall.mockResolvedValue('loaded')
  const seen: { call?: Promise<unknown>; session?: unknown } = {}
  function MountsAndCalls({ host }: { host: RendererHost }): null {
    useEffect(() => {
      seen.call = host.call('load')
      seen.session = host.activeSession()
      host.toast({ text: 'mounted' })
    }, [host])
    return null
  }
  function EnabledSlots(): React.JSX.Element {
    const { enabled, hostFor } = usePlugins()
    return (
      <>
        {enabled.map((p) => (
          <MountsAndCalls key={p.manifest.id} host={hostFor(p.manifest.id)} />
        ))}
      </>
    )
  }
  renderProvider(api, [fakeRenderer], <EnabledSlots />)
  await act(async () => {})
  await expect(seen.call).resolves.toBe('loaded')
  expect(api.pluginCall).toHaveBeenCalledWith('fake', 'load')
  expect(seen.session).toEqual({ sessionId: 's1', cwd: 'C:\\w' })
  expect(screen.getByRole('status')).toHaveTextContent('mounted')
})

test('toast shows and its action runs', async () => {
  const api = fakeApi()
  const run = vi.fn()
  function Trigger(): React.JSX.Element {
    const toast = useToast()
    return (
      <button
        type="button"
        onClick={() => toast({ text: 'Saved', action: { label: 'Undo', run } })}
      >
        go
      </button>
    )
  }
  renderProvider(api, [], <Trigger />)
  await act(async () => {})
  fireEvent.click(screen.getByRole('button', { name: 'go' }))
  const region = screen.getByRole('group', { name: 'Notifications' })
  expect(within(region).getByRole('status')).toHaveTextContent('Saved')
  fireEvent.click(within(region).getByRole('button', { name: 'Undo' }))
  expect(run).toHaveBeenCalledTimes(1)
  expect(within(region).queryByText('Saved')).toBeNull()
})

test('a toast dismisses itself after 4 seconds', async () => {
  vi.useFakeTimers()
  const api = fakeApi()
  function Trigger(): React.JSX.Element {
    const toast = useToast()
    return (
      <button type="button" onClick={() => toast({ text: 'Hello' })}>
        go
      </button>
    )
  }
  renderProvider(api, [], <Trigger />)
  await act(async () => {})
  fireEvent.click(screen.getByRole('button', { name: 'go' }))
  expect(screen.getByText('Hello')).toBeInTheDocument()
  act(() => {
    vi.advanceTimersByTime(3900)
  })
  expect(screen.getByText('Hello')).toBeInTheDocument()
  act(() => {
    vi.advanceTimersByTime(200)
  })
  expect(screen.queryByText('Hello')).toBeNull()
  // the live region itself stays mounted
  expect(screen.getByRole('group', { name: 'Notifications' })).toBeInTheDocument()
})

test('openSettings opens the plugins section', async () => {
  const seen: { host: RendererHost | null } = { host: null }
  const grabber: RendererPlugin = {
    ...fakeRenderer,
    slots: {
      settingsSection: ({ host }) => (
        <>
          <Grab id="fake" onHost={() => (seen.host = host)} />
          <div data-testid="fake-settingsSection" />
        </>
      )
    }
  }
  registry.plugins = [grabber]
  const api = fakeApi()
  api.pluginList.mockResolvedValue([fakeInfo()])
  render(<App api={api} />)
  await openPluginsSettings()
  await screen.findByTestId('fake-settingsSection')
  // from another section of the settings
  await userEvent.click(screen.getByRole('tab', { name: 'General' }))
  expect(screen.getByRole('tab', { name: 'General' })).toHaveAttribute('aria-selected', 'true')
  act(() => seen.host!.openSettings())
  expect(screen.getByRole('tab', { name: 'Plugins' })).toHaveAttribute('aria-selected', 'true')
  // and from the chat page
  await userEvent.keyboard('{Escape}')
  expect(screen.queryByRole('tablist', { name: 'Settings' })).toBeNull()
  act(() => seen.host!.openSettings())
  expect(screen.getByRole('tab', { name: 'Plugins' })).toHaveAttribute('aria-selected', 'true')
})

test('PluginProvider passes openSettings to hosts', async () => {
  const api = fakeApi()
  api.pluginList.mockResolvedValue([fakeInfo()])
  const openSettings = vi.fn()
  let host!: RendererHost
  renderProvider(api, [fakeRenderer], <Grab onHost={(h) => (host = h)} />, { openSettings })
  await act(async () => {})
  host.openSettings()
  expect(openSettings).toHaveBeenCalledTimes(1)
})

test('native agy plugin needing review shows status tag, guidance, copyable command, and actionable error', async () => {
  const api = fakeApi()
  api.agyCli.mockImplementation(async (cmd) => {
    if (cmd === 'plugins') {
      return {
        ok: true,
        command: 'plugins',
        data: [
          {
            name: 'lint-guard',
            enabled: false,
            hooks: ['pre-tool'],
            needsReview: true
          }
        ],
        text: '',
        fetchedAt: 1
      }
    }
    return {
      ok: true,
      command: cmd,
      data: cmd === 'mcp' ? [] : { skills: [] },
      text: '',
      fetchedAt: 1
    }
  })
  api.extension.mockImplementation(async (a) => {
    if (a.kind === 'catalog') return { skills: [] }
    throw new Error('EXT_PLUGIN_REVIEW: agy plugins review lint-guard')
  })
  const writeText = vi.fn(async () => {})
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText },
    configurable: true
  })

  render(<App api={api} />)
  await openPluginsSettings()

  expect(await screen.findByText('needs review')).toBeInTheDocument()
  const cmdBox = screen.getByText('agy plugins review lint-guard').closest('.cmd-copy-box')!
  expect(cmdBox).toBeInTheDocument()
  await userEvent.click(within(cmdBox as HTMLElement).getByRole('button', { name: 'Copy' }))
  expect(writeText).toHaveBeenCalledWith('agy plugins review lint-guard')

  await userEvent.click(screen.getByRole('button', { name: 'Enable' }))
  const alert = await screen.findByRole('alert')
  expect(alert).toHaveTextContent('agy plugins review lint-guard')
  expect(alert).not.toHaveTextContent('Check the source, manifest and network')
})

test('desktop plugin failure mentioning needs review surfaces review tag and guidance', async () => {
  registry.plugins = [fakeRenderer]
  const api = fakeApi()
  api.pluginList.mockResolvedValue([fakeInfo({ failed: 'Hook needs review before enabling' })])
  render(<App api={api} />)
  await openPluginsSettings()
  expect(await screen.findByText('needs review')).toBeInTheDocument()
  expect(screen.getByText('agy plugins review fake')).toBeInTheDocument()
  expect(screen.queryByTestId('fake-settingsSection')).toBeNull()
})

// --- tiny helpers kept at the bottom -------------------------------------------------------

/** Runs `fn` while `on` is true and cleans up when it turns false or on unmount. */
function useEffectOnce(on: boolean, fn: () => () => void): void {
  const ref = useRef(fn)
  useEffect(() => {
    ref.current = fn
  })
  useEffect(() => {
    if (!on) return
    return ref.current()
  }, [on])
}
