import { act, render, screen } from '@testing-library/react'
import { vi } from 'vitest'
import type { PluginInfo } from '../../src/shared/plugin-api'
import type { RendererPlugin } from '../../src/renderer/src/plugins/api'
import { PluginProvider } from '../../src/renderer/src/plugins/PluginProvider'
import { TitleBar } from '../../src/renderer/src/components/TitleBar'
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
