import { useState } from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { vi } from 'vitest'
import { CodeInkContext, plainPainter } from '../../src/renderer/src/code-ink-context'
import { Chat } from '../../src/renderer/src/components/Chat'
import { Markdown } from '../../src/renderer/src/components/Markdown'
import { Sidebar } from '../../src/renderer/src/components/Sidebar'
import type { RendererPlugin } from '../../src/renderer/src/plugins/api'
import { PluginProvider } from '../../src/renderer/src/plugins/PluginProvider'
import type { PluginInfo } from '../../src/shared/plugin-api'
import * as timeMod from '../../src/renderer/src/time'
import { emptyView } from '../../src/shared/transcript'
import type { SessionView } from '../../src/shared/types'
import { fakeApi } from './helpers'

test('streaming Markdown parses and highlights completed blocks once while only the tail updates', () => {
  const counts = new Map<string, number>()
  const tokenize = vi.fn((text: string, lang: string) => {
    counts.set(`${lang}:${text}`, (counts.get(`${lang}:${text}`) ?? 0) + 1)
    return plainPainter(text)
  })
  const block1 = '```ts\nconst stable = 1\n```'
  const { rerender, container } = render(
    <CodeInkContext.Provider value={tokenize}>
      <Markdown text={`${block1}\n\nStreaming start`} live />
    </CodeInkContext.Provider>
  )
  const firstCodeEl = container.querySelector('pre code')
  expect(counts.get('ts:const stable = 1\n')).toBe(1)

  rerender(
    <CodeInkContext.Provider value={tokenize}>
      <Markdown text={`${block1}\n\nStreaming start more tokens`} live />
    </CodeInkContext.Provider>
  )
  expect(counts.get('ts:const stable = 1\n')).toBe(1)
  expect(container.querySelector('pre code')).toBe(firstCodeEl)
  expect(container).toHaveTextContent('Streaming start more tokens')
})

test('memoized Chat and Sidebar skip re-renders when a parent updates for a background session', async () => {
  const api = fakeApi()
  api.listSessions.mockResolvedValue([
    { sessionId: 's1', title: 'Active chat', cwd: 'C:\\w', updatedAt: '2026-12-20T00:00:00Z' },
    { sessionId: 's2', title: 'Background chat', cwd: 'C:\\w2', updatedAt: '2026-12-20T00:00:00Z' }
  ])
  const toolCardRender = vi.fn(() => <div data-testid="spy-card">ok</div>)
  const spyPlugin: RendererPlugin = {
    manifest: {
      id: 'spy',
      name: { en: 'Spy', zh: 'Spy' },
      description: { en: 'Spy', zh: 'Spy' },
      version: '1.0.0'
    },
    slots: { toolCards: { ping: toolCardRender } }
  }
  const spyPlugins = [spyPlugin]
  const spyInfo: PluginInfo = { ...spyPlugin.manifest, enabled: true }
  api.pluginList.mockResolvedValue([spyInfo])

  const view1: SessionView = emptyView('s1', {
    cwd: 'C:\\w',
    items: [
      { type: 'user', id: 'u1', text: 'hi' },
      {
        type: 'tool',
        id: 't1',
        name: 'mcp_agyhost_spy_ping',
        kind: 'other',
        status: 'completed',
        title: 'Ping',
        paths: [],
        diffs: []
      },
      { type: 'agent', id: 'a1', text: '```ts\nconst x = 1\n```\n\ndone' }
    ]
  })
  const statuses = { s2: 'running' as const }
  const openIds = ['s1', 's2']
  const onOpen = vi.fn()
  const onRestart = vi.fn()
  const onOpenActivity = vi.fn()
  const onOpenActivityItem = vi.fn()
  const activeSession = () => ({ sessionId: 's1', cwd: 'C:\\w' })
  const openSettings = vi.fn()

  function Harness(): React.JSX.Element {
    const [bgTick, setBgTick] = useState(0)
    return (
      <PluginProvider
        api={api}
        plugins={spyPlugins}
        activeSession={activeSession}
        openSettings={openSettings}
      >
        <button type="button" onClick={() => setBgTick((n) => n + 1)}>
          bg-tick:{bgTick}
        </button>
        <Sidebar
          api={api}
          activeId="s1"
          openIds={openIds}
          sessionStatuses={statuses}
          onOpen={onOpen}
        />
        <Chat
          view={view1}
          api={api}
          onRestart={onRestart}
          onOpenActivity={onOpenActivity}
          onOpenActivityItem={onOpenActivityItem}
        />
      </PluginProvider>
    )
  }

  render(<Harness />)
  expect(await screen.findByTestId('spy-card')).toBeInTheDocument()
  await act(async () => {})
  toolCardRender.mockClear()
  const timeSpy = vi.spyOn(timeMod, 'relativeTime')
  try {
    fireEvent.click(screen.getByRole('button', { name: 'bg-tick:0' }))
    expect(screen.getByRole('button', { name: 'bg-tick:1' })).toBeInTheDocument()
    expect(toolCardRender).not.toHaveBeenCalled()
    expect(timeSpy).not.toHaveBeenCalled()
  } finally {
    timeSpy.mockRestore()
  }
})
