import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Composer } from '../../src/renderer/src/components/Composer'
import { ContextCard } from '../../src/renderer/src/components/ContextCard'
import { SessionRail } from '../../src/renderer/src/components/SessionRail'
import { applyHostEvent } from '../../src/shared/transcript'
import type { QueuedPrompt, SessionView } from '../../src/shared/types'
import { fakeApi, turn1View } from './helpers'

const withMode = (v: SessionView, mode: string): SessionView => ({
  ...v,
  configOptions: v.configOptions.map((o) => (o.id === 'mode' ? { ...o, currentValue: mode } : o))
})

test('an unsent draft survives switching away and back; sending clears it', async () => {
  const api = fakeApi()
  const view = turn1View()
  const { unmount } = render(<Composer view={view} sessionId="s1" api={api} queue={[]} />)
  await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), 'half a thought')
  unmount()
  const again = render(<Composer view={view} sessionId="s1" api={api} queue={[]} />)
  const box = screen.getByRole('textbox', { name: 'Message' })
  expect(box).toHaveValue('half a thought')
  await userEvent.type(box, '{Enter}')
  expect(api.send).toHaveBeenCalledWith('s1', 'half a thought')
  again.unmount()
  render(<Composer view={view} sessionId="s1" api={api} queue={[]} />)
  expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('')
})

test('drafts are per session', async () => {
  const api = fakeApi()
  const { unmount } = render(<Composer view={turn1View()} sessionId="s1" api={api} queue={[]} />)
  await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), 'for s1')
  unmount()
  render(<Composer view={turn1View()} sessionId="s2" api={api} queue={[]} />)
  expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('')
})

test('Up in an empty composer brings back the last message sent in this session', async () => {
  render(<Composer view={turn1View()} sessionId="s1" api={fakeApi()} queue={[]} />)
  const box = screen.getByRole('textbox', { name: 'Message' })
  await userEvent.click(box)
  await userEvent.keyboard('{ArrowUp}')
  expect((box as HTMLTextAreaElement).value).toMatch(/^Execute these 4 steps/)
})

test('Up does nothing when the composer already has text', async () => {
  render(<Composer view={turn1View()} sessionId="s1" api={fakeApi()} queue={[]} />)
  const box = screen.getByRole('textbox', { name: 'Message' })
  await userEvent.type(box, 'mine{ArrowUp}')
  expect(box).toHaveValue('mine')
})

test('the mode pill is tinted when the mode is not Default', () => {
  const { rerender } = render(
    <Composer view={turn1View()} sessionId="s1" api={fakeApi()} queue={[]} />
  )
  expect(screen.getByRole('button', { name: 'Permission mode' })).not.toHaveAttribute('data-tone')
  rerender(
    <Composer view={withMode(turn1View(), 'auto')} sessionId="s1" api={fakeApi()} queue={[]} />
  )
  expect(screen.getByRole('button', { name: 'Permission mode' })).toHaveAttribute(
    'data-tone',
    'auto'
  )
})

test('queued messages have a header saying when they go out', () => {
  const queue: QueuedPrompt[] = [
    { id: 'q1', sessionId: 's1', text: 'one', createdAt: 1 },
    { id: 'q2', sessionId: 's1', text: 'two', createdAt: 2 }
  ]
  const running = applyHostEvent(turn1View(), { kind: 'turn_start', text: 'x' })
  render(<Composer view={running} sessionId="s1" api={fakeApi()} queue={queue} />)
  expect(screen.getByText('2 queued, sent in order when this turn ends')).toBeInTheDocument()
})

test('context card warns as the window fills and says how much is left', () => {
  const { container, rerender } = render(
    <ContextCard usage={{ used: 100, size: 1000 }} sessionId="s1" api={fakeApi()} />
  )
  expect(screen.getByText('900 tokens left')).toBeInTheDocument()
  expect(container.querySelector('.context-bar')).not.toHaveClass('warn')
  rerender(<ContextCard usage={{ used: 750, size: 1000 }} sessionId="s1" api={fakeApi()} />)
  expect(container.querySelector('.context-bar')).toHaveClass('warn')
  rerender(<ContextCard usage={{ used: 950, size: 1000 }} sessionId="s1" api={fakeApi()} />)
  expect(container.querySelector('.context-bar')).toHaveClass('danger')
})

test('session card shows folder, model, mode and id, with copy buttons', async () => {
  const writeText = vi.fn(async () => {})
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  render(<SessionRail view={turn1View()} api={fakeApi()} />)
  const card = screen.getByRole('region', { name: 'Session' })
  expect(within(card).getByText('C:\\work\\proj')).toBeInTheDocument()
  expect(within(card).getByText('Gemini 4 Hydrogen')).toBeInTheDocument()
  expect(within(card).getByText('High')).toBeInTheDocument()
  expect(within(card).getByText('Default')).toBeInTheDocument()
  await act(async () => {
    fireEvent.click(within(card).getByRole('button', { name: 'Copy folder path' }))
  })
  expect(writeText).toHaveBeenCalledWith('C:\\work\\proj')
  expect(within(card).getByRole('button', { name: 'Copy folder path' })).toHaveAttribute(
    'title',
    'Copied'
  )
  await act(async () => {
    fireEvent.click(within(card).getByRole('button', { name: 'Copy session id' }))
  })
  expect(writeText).toHaveBeenCalledWith('s1')
})

test('files card lists the files this session edited and read, edited first', () => {
  render(<SessionRail view={turn1View()} api={fakeApi()} />)
  const card = screen.getByRole('region', { name: 'Files' })
  const rows = within(card).getAllByRole('listitem')
  expect(rows.map((r) => r.textContent)).toEqual(['out.txtEdited', 'hello.txtRead'])
  expect(rows[0]).toHaveAttribute('title', expect.stringMatching(/out\.txt$/))
})

test('files card with nothing touched yet', () => {
  render(<SessionRail view={{ ...turn1View(), items: [] }} api={fakeApi()} />)
  const card = screen.getByRole('region', { name: 'Files' })
  expect(within(card).getByText('No files touched yet')).toBeInTheDocument()
})

const repoSummary = (root: string, commonDir: string, branch: string, base?: string) =>
  ({
    repo: { kind: 'repo', root, commonDir, branch, head: 'abc' },
    ...(base && {
      base: {
        branch: base,
        ref: base,
        mergeBase: null,
        ahead: 0,
        behind: 0,
        unknown: false,
        isDefault: true
      }
    }),
    files: [],
    additions: 0,
    deletions: 0,
    dirty: false
  }) as never

test('session card shows the current branch for a repo session', () => {
  render(
    <SessionRail
      view={turn1View()}
      api={fakeApi()}
      summary={repoSummary('C:\\work\\proj', 'C:\\work\\proj\\.git', 'dev', 'main')}
    />
  )
  const card = screen.getByRole('region', { name: 'Session' })
  expect(within(card).getByText('dev')).toBeInTheDocument()
  expect(within(card).queryByText('Worktree')).toBeNull()
})

test('session card marks a ready worktree session and shows its recorded source branch', () => {
  render(
    <SessionRail
      view={turn1View()}
      api={fakeApi()}
      summary={repoSummary('C:/wt/x', 'D:/elsewhere/.git', 'agy/x', 'other-compare-base')}
      row={{ sessionId: 's1', worktree: 'ready', sourceBranch: 'main', branch: 'agy/x' }}
    />
  )
  const card = screen.getByRole('region', { name: 'Session' })
  expect(within(card).getByText('agy/x')).toBeInTheDocument()
  expect(within(card).getByText('Worktree')).toBeInTheDocument()
  expect(within(card).getByText('main')).toBeInTheDocument()
  expect(within(card).queryByText('other-compare-base')).toBeNull()
})

test('a repo whose git dir is elsewhere (not a worktree) gets no Worktree badge', () => {
  render(
    <SessionRail
      view={turn1View()}
      api={fakeApi()}
      summary={repoSummary('C:/work/proj', 'D:/gitdirs/proj', 'dev', 'main')}
      row={{ sessionId: 's1' }}
    />
  )
  const card = screen.getByRole('region', { name: 'Session' })
  expect(within(card).getByText('dev')).toBeInTheDocument()
  expect(within(card).queryByText('Worktree')).toBeNull()
  expect(within(card).queryByText('Source branch')).toBeNull()
})

test('a removed worktree session says it was cleaned up', () => {
  render(
    <SessionRail
      view={turn1View()}
      api={fakeApi()}
      row={{ sessionId: 's1', worktree: 'removed', sourceBranch: 'main' }}
    />
  )
  const card = screen.getByRole('region', { name: 'Session' })
  expect(within(card).getByText('worktree cleaned up')).toBeInTheDocument()
  expect(within(card).queryByText('Worktree', { selector: '.fact-badge' })).toBeNull()
})
