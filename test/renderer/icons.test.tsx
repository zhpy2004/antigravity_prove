import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '../../src/renderer/src/App'
import { Icon, type IconName } from '../../src/renderer/src/components/Icon'
import { ChangesCard } from '../../src/renderer/src/components/ChangesCard'
import { DiffFileMenu } from '../../src/renderer/src/components/diff/DiffFileMenu'
import { PrButton } from '../../src/renderer/src/components/diff/PrButton'
import { Sidebar } from '../../src/renderer/src/components/Sidebar'
import type { PrState } from '../../src/renderer/src/git-store'
import { fakeApi, turn1View } from './helpers'

test.each(['more', 'gauge', 'alert', 'lock', 'info', 'user', 'activity', 'external'] as IconName[])(
  'icon %s renders a path',
  (n) => {
    const { container } = render(<Icon name={n} />)
    expect(container.querySelector('path')?.getAttribute('d')).toBeTruthy()
  }
)

test('no glyph icons left: the session menu button draws an svg, not ⋯', async () => {
  const api = fakeApi()
  api.listSessions.mockResolvedValue([
    { sessionId: 'a', title: 'Alpha', cwd: 'E:\\proj', source: 'app' }
  ])
  render(<Sidebar api={api} activeId={null} onOpen={vi.fn()} onSelect={vi.fn()} />)
  const btn = (await screen.findAllByRole('button', { name: 'Session actions' }))[0]
  expect(btn.textContent).not.toContain('⋯')
  expect(btn.querySelector('svg.icon')).not.toBeNull()
})

test('no glyph icons left: the diff file menu button draws an svg, not ⋯', () => {
  render(
    <DiffFileMenu
      api={fakeApi()}
      sessionId="s"
      root="E:\\proj"
      path="a.ts"
      deleted={false}
      onFail={vi.fn()}
    />
  )
  const btn = screen.getByRole('button', { name: 'File actions' })
  expect(btn.textContent).not.toContain('⋯')
  expect(btn.querySelector('svg.icon')).not.toBeNull()
})

const boundPr = {
  url: 'https://github.com/o/r/pull/12',
  number: 12,
  branch: 'feat',
  state: 'OPEN' as const
}

test('no glyph icons left: the Changes card PR link draws an svg, not ↗', async () => {
  const view = { ...turn1View(), items: [], running: false }
  const summary = {
    repo: { kind: 'repo' as const, root: 'C:\\p', commonDir: 'x', branch: 'main', head: 'abc' },
    files: [],
    additions: 0,
    deletions: 0,
    dirty: false
  }
  render(
    <ChangesCard view={view} summary={summary} onOpenDiff={() => {}} pr={boundPr} api={fakeApi()} />
  )
  await userEvent.click(screen.getByRole('button', { name: 'Changes' }))
  const btn = screen.getByRole('button', { name: 'Open PR #12 on GitHub' })
  expect(btn.textContent).not.toContain('↗')
  expect(btn.querySelector('svg.icon')).not.toBeNull()
})

test('no glyph icons left: the View PR button draws an svg, not ↗', () => {
  const view = { ...turn1View(), items: [], running: false }
  const state = {
    gh: { installed: true, authed: true, github: { owner: 'o', repo: 'r' } },
    branch: 'feat',
    pr: boundPr,
    pushed: true,
    dirty: false
  } as unknown as PrState
  render(<PrButton api={fakeApi()} view={view} summary={null} branchPrefix="agy" pr={{ state }} />)
  const btn = screen.getByRole('button', { name: /View PR/ })
  expect(btn.textContent).not.toContain('↗')
  expect(btn.querySelector('svg.icon')).not.toBeNull()
})

test('settings nav items carry icons', async () => {
  render(<App api={fakeApi()} />)
  await userEvent.click(await screen.findByRole('button', { name: 'Settings' }))
  const tabs = screen.getAllByRole('tab')
  expect(tabs).toHaveLength(6)
  const expected: Record<string, IconName> = {
    general: 'gear',
    account: 'user',
    usage: 'gauge',
    agy: 'lock',
    extensions: 'puzzle',
    about: 'info'
  }
  for (const tab of tabs) {
    const id = tab.id.replace('settings-tab-', '')
    const svg = tab.querySelector('svg.icon')
    expect(svg, id).not.toBeNull()
    const { container } = render(<Icon name={expected[id]} />)
    expect(svg!.querySelector('path')!.getAttribute('d'), id).toBe(
      container.querySelector('path')!.getAttribute('d')
    )
  }
})
