import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi, type Mock } from 'vitest'
import { applyHostEvent, emptyView } from '../../src/shared/transcript'
import { Chat } from '../../src/renderer/src/components/Chat'
import { PluginProvider } from '../../src/renderer/src/plugins/PluginProvider'
import { fakeRenderer } from '../fixtures/plugins/fake.renderer'
import type { PluginInfo } from '../../src/shared/plugin-api'
import { fakeApi } from './helpers'

function stubClipboard(): Mock {
  const writeText = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  return writeText
}

afterEach(() => {
  Reflect.deleteProperty(navigator, 'clipboard')
})

const INFO: PluginInfo = { ...fakeRenderer.manifest, enabled: true } as PluginInfo

async function renderUserMessage(text: string): Promise<void> {
  const api = fakeApi()
  api.pluginList.mockResolvedValue([INFO])
  const view = applyHostEvent(emptyView('s1'), { kind: 'turn_start', text })
  render(
    <PluginProvider
      api={api}
      plugins={[fakeRenderer]}
      activeSession={() => null}
      openSettings={() => {}}
    >
      <Chat view={{ ...view, running: false }} mode="normal" api={api} />
    </PluginProvider>
  )
  await act(async () => {})
}

test('a user message has its own Copy, which copies what the user typed', async () => {
  const writeText = stubClipboard()
  // a plugin block in front of the text is shown separately and is not part of the copy
  await renderUserMessage(
    '<fake-note label="notes.md">\nquoted note\n</fake-note>\n\nfix the parser'
  )
  const bar = screen.getByRole('group', { name: 'Your message actions' })
  await userEvent.click(within(bar).getByRole('button', { name: 'Copy' }))
  expect(writeText).toHaveBeenCalledWith('fix the parser')
  expect(await screen.findByText('Copied')).toBeInTheDocument()
})

test('the toolbar sits in a full-width row below the bubble, reachable with the keyboard', async () => {
  await renderUserMessage('hello')
  const row = document.querySelector('.user-row') as HTMLElement
  expect(row).not.toBeNull()
  const bubble = row.querySelector('.msg.user')
  const bar = within(row).getByRole('group', { name: 'Your message actions' })
  expect(bar).toHaveClass('msg-actions', 'user-actions')
  // below the bubble, not inside it (the bubble's text stays clean to select)
  expect(bubble?.contains(bar)).toBe(false)
  expect(bubble!.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  // only Copy: plugin message actions are for agent replies
  expect(within(bar).getAllByRole('button')).toHaveLength(1)
  await userEvent.tab()
  expect(within(bar).getByRole('button', { name: 'Copy' })).toHaveFocus()
})

test('an empty user message has no toolbar', async () => {
  await renderUserMessage('   ')
  expect(screen.queryByRole('group', { name: 'Your message actions' })).toBeNull()
})
