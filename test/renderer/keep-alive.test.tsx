import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '../../src/renderer/src/App'
import { DiffPane } from '../../src/renderer/src/components/diff/DiffPane'
import { DEFAULT_SETTINGS } from '../../src/shared/app-settings'
import type { DiffResult } from '../../src/shared/git-types'
import { fakeApi, turn1View } from './helpers'

const REPO = {
  kind: 'repo' as const,
  root: 'C:\\work\\proj',
  commonDir: 'x',
  branch: 'feat',
  head: 'abc'
}
const DIFF: DiffResult = {
  repo: REPO,
  base: {
    branch: 'main',
    ref: 'main',
    mergeBase: 'm1',
    ahead: 1,
    behind: 0,
    unknown: false,
    isDefault: true
  },
  files: [
    { path: 'a.ts', status: 'M', additions: 1, deletions: 1, binary: false, untracked: false },
    { path: 'b.ts', status: 'M', additions: 1, deletions: 1, binary: false, untracked: false }
  ],
  additions: 2,
  deletions: 2,
  dirty: true,
  commits: [{ sha: 'aaa111', subject: 'Fix bug', author: 'me', at: 1 }],
  patch: [
    'diff --git a/a.ts b/a.ts',
    '--- a/a.ts',
    '+++ b/a.ts',
    '@@ -1 +1 @@',
    '-old a',
    '+new a',
    'diff --git a/b.ts b/b.ts',
    '--- a/b.ts',
    '+++ b/b.ts',
    '@@ -1 +1 @@',
    '-old b',
    '+new b'
  ].join('\n')
}
const { patch: _p, commits: _c, ...SUMMARY } = DIFF
void _p
void _c

test('collapsing Sidebar preserves folder collapse state and search query, and Ctrl+N still works', async () => {
  const user = userEvent.setup()
  const api = fakeApi()
  api.listSessions.mockResolvedValue([
    { sessionId: 's1', title: 'Alpha', cwd: 'C:\\projA' },
    { sessionId: 's2', title: 'Beta', cwd: 'C:\\projB' }
  ])
  api.loadSession.mockResolvedValue({ sessionId: 's1', configOptions: [] })
  render(<App api={api} />)

  // Open a session, collapse projB, type a filter, then collapse the sidebar.
  await user.click(await screen.findByRole('button', { name: /Alpha/ }))
  const sidebarNav = document.querySelector('nav.sidebar') as HTMLElement
  await user.click(within(sidebarNav).getByRole('button', { name: 'projB' }))
  const search = within(sidebarNav).getByRole('searchbox', { name: 'Filter sessions' })
  await user.type(search, 'Alp')

  await user.click(screen.getByRole('button', { name: 'Hide sidebar' }))
  expect(screen.queryByRole('navigation', { name: 'Sessions' })).toBeNull()
  expect(sidebarNav).toBeInTheDocument()
  expect(sidebarNav).toHaveAttribute('hidden')

  // Global Ctrl+N opens the welcome screen even while sidebar is collapsed.
  await user.keyboard('{Control>}n{/Control}')
  expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument()

  // Expanding sidebar restores exact filter query and folder collapse state.
  await user.click(screen.getByRole('button', { name: 'Show sidebar' }))
  expect(within(sidebarNav).getByRole('searchbox', { name: 'Filter sessions' })).toHaveValue('Alp')
  await user.clear(within(sidebarNav).getByRole('searchbox', { name: 'Filter sessions' }))
  expect(within(sidebarNav).getByRole('button', { name: 'projB' })).toHaveAttribute(
    'aria-expanded',
    'false'
  )
})

test('switching WorkspaceTools tabs keeps DiffPane scope, expanded files, scroll, and comment drafts alive', async () => {
  const user = userEvent.setup()
  const api = fakeApi()
  api.listSessions.mockResolvedValue([{ sessionId: 's1', title: 'Main', cwd: 'C:\\work\\proj' }])
  api.loadSession.mockResolvedValue({ sessionId: 's1', configOptions: [] })
  api.gitChanges.mockResolvedValue(SUMMARY)
  api.gitDiff.mockResolvedValue(DIFF)
  render(<App api={api} />)

  await user.click(await screen.findByRole('button', { name: 'Main' }))
  await user.click(screen.getByRole('button', { name: 'Show session rail' }))
  await user.click(await screen.findByRole('button', { name: /Open diff/ }))
  await screen.findByText('a.ts')

  // Collapse a.ts, change scope to Uncommitted, scroll down, and start a draft comment on b.ts.
  const aHead = screen.getByRole('button', { name: /a\.ts/ })
  await user.click(aHead)
  expect(aHead).toHaveAttribute('aria-expanded', 'false')
  await user.click(screen.getByRole('button', { name: /All changes/ }))
  await user.click(screen.getByRole('option', { name: 'Uncommitted' }))
  const list = document.querySelector('.diff-files') as HTMLElement
  act(() => {
    list.scrollTop = 240
    fireEvent.scroll(list)
  })
  const bFile = document.querySelector('[data-path="b.ts"]') as HTMLElement
  await user.click(within(bFile).getByRole('button', { name: 'Comment on line 1' }))
  const box = within(bFile).getByRole('textbox')
  await user.type(box, 'keep this draft')

  // Switch to Activity tab inside WorkspaceTools, then back to Diff.
  await user.click(screen.getByRole('button', { name: 'New tab' }))
  await user.click(screen.getByRole('menuitem', { name: 'Activity' }))
  expect(screen.queryByRole('region', { name: 'Diff' })).toBeNull()
  await user.click(screen.getByRole('tab', { name: 'Changes' }))

  expect(screen.getByRole('button', { name: /a\.ts/ })).toHaveAttribute('aria-expanded', 'false')
  expect(screen.getByRole('button', { name: /Uncommitted/ })).toBeInTheDocument()
  expect((document.querySelector('.diff-files') as HTMLElement).scrollTop).toBe(240)
  expect(screen.getByRole('textbox', { name: 'Comment' })).toHaveValue('keep this draft')

  // Only WorkspaceTools owns the panel resize separator (no duplicate inside DiffPane).
  expect(screen.getAllByRole('separator', { name: /width/i })).toHaveLength(1)
  expect(document.querySelector('.diff-resize')).toBeNull()
})

test('standalone DiffPane has no duplicate resize handle', () => {
  const api = fakeApi()
  api.gitDiff.mockResolvedValue(DIFF)
  render(
    <DiffPane
      api={api}
      view={turn1View()}
      summary={SUMMARY}
      onClose={vi.fn()}
      settings={DEFAULT_SETTINGS.diff}
      onSettings={vi.fn()}
    />
  )
  expect(document.querySelector('.diff-resize')).toBeNull()
  expect(screen.queryByRole('separator', { name: /Resize diff/i })).toBeNull()
})
