import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Sidebar } from '../../src/renderer/src/components/Sidebar'
import type { HostBroadcast } from '../../src/shared/ipc-contract'
import type { SessionSummary, SessionView } from '../../src/shared/types'
import { fakeApi } from './helpers'

const LIVE: SessionSummary = { sessionId: 'a', title: 'Alpha', cwd: 'E:\\proj', source: 'app' }
const OLD: SessionSummary = {
  sessionId: 'b',
  title: 'Beta',
  cwd: 'E:\\proj',
  source: 'desktop',
  inProject: true,
  archivedAt: 5
}

function setup(list: SessionSummary[], extra: Partial<Parameters<typeof Sidebar>[0]> = {}) {
  const api = fakeApi()
  api.listSessions.mockResolvedValue(list)
  api.archiveSession.mockResolvedValue({ ok: true })
  let push: (e: HostBroadcast) => void = () => {}
  api.onHost.mockImplementation((cb: (e: HostBroadcast) => void) => {
    push = cb
    return () => {}
  })
  const onOpen = vi.fn()
  const onSelect = vi.fn()
  render(<Sidebar api={api} activeId={null} onOpen={onOpen} onSelect={onSelect} {...extra} />)
  return { api, onSelect, push: (e: HostBroadcast) => act(async () => push(e)) }
}

test('right-click opens the menu and Archive calls archiveSession', async () => {
  const { api } = setup([LIVE])
  await userEvent.pointer({ keys: '[MouseRight]', target: await screen.findByText('Alpha') })
  await userEvent.click(screen.getByRole('menuitem', { name: /Archive/ }))
  expect(api.archiveSession).toHaveBeenCalledWith('a')
  expect(screen.queryByRole('menu')).toBeNull()
})

test('the hover ⋯ button opens the same menu and Esc closes it', async () => {
  const { api } = setup([LIVE])
  await userEvent.click((await screen.findAllByRole('button', { name: 'Session actions' }))[0])
  expect(screen.getByRole('menuitem', { name: /Archive/ })).toBeEnabled()
  await userEvent.keyboard('{Escape}')
  expect(screen.queryByRole('menu')).toBeNull()
  expect(api.archiveSession).not.toHaveBeenCalled()
})

test('archived sessions leave their group and show under Archived (N), where they open and unarchive', async () => {
  const { api, onSelect } = setup([LIVE, OLD])
  await screen.findByRole('button', { name: 'Alpha' })
  expect(screen.queryByRole('button', { name: 'Beta' })).toBeNull()
  const toggle = screen.getByRole('button', { name: /Archived \(1\)/ })
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await userEvent.click(toggle)
  await userEvent.click(screen.getByRole('button', { name: 'Beta' }))
  expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'b' }))
  await userEvent.click(screen.getByRole('button', { name: 'Unarchive: Beta' }))
  expect(api.unarchiveSession).toHaveBeenCalledWith('b')
})

test('Archived (N) is hidden when nothing is archived', async () => {
  setup([LIVE])
  await screen.findByRole('button', { name: 'Alpha' })
  expect(screen.queryByText(/Archived/)).toBeNull()
})

test('a running session cannot be archived: the item is disabled and explains why', async () => {
  const views = { a: { running: true } as SessionView }
  const { api } = setup([LIVE], { views })
  await userEvent.pointer({ keys: '[MouseRight]', target: await screen.findByText('Alpha') })
  const item = screen.getByRole('menuitem', { name: /Archive/ })
  expect(item).toBeDisabled()
  expect(
    within(screen.getByRole('menu')).getByText("A running session can't be archived")
  ).toBeTruthy()
  await userEvent.click(item)
  expect(api.archiveSession).not.toHaveBeenCalled()
})

test('a main-side refusal (running) shows an error instead of hiding the session', async () => {
  const { api } = setup([LIVE])
  api.archiveSession.mockResolvedValue({ ok: false, reason: 'running' })
  await userEvent.click((await screen.findAllByRole('button', { name: 'Session actions' }))[0])
  await userEvent.click(screen.getByRole('menuitem', { name: /Archive/ }))
  expect(await screen.findByRole('alert')).toHaveTextContent("A running session can't be archived")
})

test('a { type: "sessions" } broadcast re-reads the list', async () => {
  const { api, push } = setup([LIVE])
  await screen.findByRole('button', { name: 'Alpha' })
  expect(api.listSessions).toHaveBeenCalledTimes(1)
  api.listSessions.mockResolvedValue([LIVE, OLD])
  await push({ type: 'sessions' })
  expect(await screen.findByRole('button', { name: /Archived \(1\)/ })).toBeTruthy()
  expect(api.listSessions).toHaveBeenCalledTimes(2)
})
