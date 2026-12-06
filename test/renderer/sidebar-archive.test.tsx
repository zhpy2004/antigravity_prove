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
  const { unmount } = render(
    <Sidebar api={api} activeId={null} onOpen={onOpen} onSelect={onSelect} {...extra} />
  )
  return { api, unmount, onSelect, push: (e: HostBroadcast) => act(async () => push(e)) }
}

async function action(title: string, name: string): Promise<void> {
  await userEvent.pointer({ keys: '[MouseRight]', target: await screen.findByText(title) })
  await userEvent.click(screen.getByRole('menuitem', { name }))
}

test('pins from different projects share one top group, persist once, and unpin to their project', async () => {
  const other = { ...LIVE, sessionId: 'c', title: 'Gamma', cwd: '/D%3A/other' }
  const rows = [LIVE, other, { ...LIVE, sessionId: 'd', title: 'Delta' }]
  const first = setup(rows)
  await action('Alpha', 'Pin')
  await action('Gamma', 'Pin')
  expect(first.onSelect).not.toHaveBeenCalled()
  first.unmount()
  const { onSelect, api, push } = setup(rows)
  const pinned = (await screen.findByText('Pinned')).closest<HTMLElement>('.sidebar-group')!
  expect(pinned.previousElementSibling).toBeNull()
  expect(
    within(pinned)
      .getAllByRole('button', { name: /Gamma|Alpha/ })
      .map((b) => b.textContent)
  ).toEqual(['Gamma', 'Alpha'])
  expect(screen.getAllByText('Gamma')).toHaveLength(1)
  await userEvent.click(screen.getByText('Gamma'))
  expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ cwd: 'D:\\other' }))
  await action('Gamma', 'Unpin')
  expect(within(pinned).queryByText('Gamma')).toBeNull()
  expect(screen.getByText('other').closest('.sidebar-group')).toHaveTextContent('Gamma')
  api.listSessions.mockResolvedValue([{ ...LIVE, archivedAt: 1 }, other])
  await push({ type: 'sessions' })
  expect(screen.queryByText('Pinned')).toBeNull()
})

test('rename edits in place, cancels with Esc and survives list refresh and remount', async () => {
  const onList = vi.fn()
  const { unmount, push } = setup([LIVE], { onList })
  await action('Alpha', 'Rename')
  expect(screen.getByRole('textbox', { name: 'Session name' })).toHaveFocus()
  await userEvent.keyboard('Discard{Escape}')
  await action('Alpha', 'Rename')
  await userEvent.keyboard('  New title  {Enter}')
  await push({ type: 'sessions' })
  expect(onList).toHaveBeenLastCalledWith([{ ...LIVE, title: 'New title' }])
  unmount()
  setup([LIVE])
  await screen.findByText('New title')
  await userEvent.type(screen.getByRole('searchbox'), 'new')
  expect(screen.getByText('New title')).toBeInTheDocument()
  await action('New title', 'Rename')
  await userEvent.keyboard('  {Tab}')
  expect(screen.getByText('New title')).toBeInTheDocument()
})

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

test('one archive causes no list read from the click; the broadcast causes exactly one', async () => {
  const { api, push } = setup([LIVE])
  await screen.findByRole('button', { name: 'Alpha' })
  await userEvent.pointer({ keys: '[MouseRight]', target: screen.getByText('Alpha') })
  await userEvent.click(screen.getByRole('menuitem', { name: /Archive/ }))
  expect(api.listSessions).toHaveBeenCalledTimes(1)
  api.listSessions.mockResolvedValue([{ ...LIVE, archivedAt: 9 }])
  await push({ type: 'sessions' })
  expect(api.listSessions).toHaveBeenCalledTimes(2)
})

test('an older listSessions response cannot overwrite a newer one', async () => {
  const { api, push } = setup([LIVE])
  await screen.findByRole('button', { name: 'Alpha' })
  let slow: (l: SessionSummary[]) => void = () => {}
  api.listSessions.mockImplementationOnce(() => new Promise((r) => (slow = r)))
  api.listSessions.mockResolvedValueOnce([LIVE, OLD])
  await push({ type: 'sessions' })
  await push({ type: 'sessions' })
  expect(await screen.findByRole('button', { name: /Archived \(1\)/ })).toBeTruthy()
  await act(async () => slow([LIVE]))
  expect(screen.getByRole('button', { name: /Archived \(1\)/ })).toBeTruthy()
})

test('clicking the opener again closes its menu; Esc from a right-click menu refocuses the row', async () => {
  setup([LIVE])
  const more = (await screen.findAllByRole('button', { name: 'Session actions' }))[0]
  await userEvent.click(more)
  expect(more).toHaveAttribute('aria-expanded', 'true')
  await userEvent.click(more)
  expect(screen.queryByRole('menu')).toBeNull()
  expect(more).toHaveAttribute('aria-expanded', 'false')
  await userEvent.pointer({ keys: '[MouseRight]', target: screen.getByText('Alpha') })
  await userEvent.keyboard('{Escape}')
  expect(screen.getByRole('button', { name: 'Alpha' })).toHaveFocus()
})

test('a refused archive returns focus to the opener', async () => {
  const { api } = setup([LIVE])
  api.archiveSession.mockResolvedValue({ ok: false, reason: 'running' })
  const more = (await screen.findAllByRole('button', { name: 'Session actions' }))[0]
  await userEvent.click(more)
  await userEvent.click(screen.getByRole('menuitem', { name: /Archive/ }))
  await screen.findByRole('alert')
  expect(more).toHaveFocus()
})

test('a dirty worktree asks first; Archive anyway archives with force, Cancel does nothing', async () => {
  const { api } = setup([LIVE])
  api.archiveSession.mockResolvedValueOnce({
    ok: false,
    reason: 'dirty',
    files: 1,
    fingerprint: 'fp1'
  })
  await userEvent.pointer({ keys: '[MouseRight]', target: await screen.findByText('Alpha') })
  await userEvent.click(screen.getByRole('menuitem', { name: /Archive/ }))
  const dialog = await screen.findByRole('dialog')
  expect(dialog).toHaveTextContent(
    '1 file has uncommitted changes. They will be lost when the worktree is cleaned up.'
  )
  await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(api.archiveSession).toHaveBeenCalledTimes(1)

  api.archiveSession.mockResolvedValueOnce({
    ok: false,
    reason: 'dirty',
    files: 1,
    fingerprint: 'fp1'
  })
  await userEvent.click((await screen.findAllByRole('button', { name: 'Session actions' }))[0])
  await userEvent.click(screen.getByRole('menuitem', { name: /Archive/ }))
  await userEvent.click(
    within(await screen.findByRole('dialog')).getByRole('button', { name: 'Archive anyway' })
  )
  expect(api.archiveSession).toHaveBeenLastCalledWith('a', { force: true, fingerprint: 'fp1' })
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('the dirty dialog pluralises and explains an unreadable worktree', async () => {
  const { api } = setup([LIVE])
  const ask = async (files: number): Promise<HTMLElement> => {
    api.archiveSession.mockResolvedValueOnce({
      ok: false,
      reason: 'dirty',
      files,
      fingerprint: 'fp1'
    })
    await userEvent.pointer({ keys: '[MouseRight]', target: await screen.findByText('Alpha') })
    await userEvent.click(screen.getByRole('menuitem', { name: /Archive/ }))
    return screen.findByRole('dialog')
  }
  let dialog = await ask(3)
  expect(dialog).toHaveTextContent('3 files have uncommitted changes.')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  dialog = await ask(-1)
  expect(dialog).toHaveTextContent("Couldn't read this worktree's changes; they may be lost")
})
