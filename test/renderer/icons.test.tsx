import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '../../src/renderer/src/App'
import { Icon, type IconName } from '../../src/renderer/src/components/Icon'
import { DiffFileMenu } from '../../src/renderer/src/components/diff/DiffFileMenu'
import { Sidebar } from '../../src/renderer/src/components/Sidebar'
import { fakeApi } from './helpers'

test.each(['more', 'gauge', 'alert', 'lock', 'info', 'user', 'activity'] as IconName[])(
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

test('settings nav items carry icons', async () => {
  render(<App api={fakeApi()} />)
  await userEvent.click(await screen.findByRole('button', { name: 'Settings' }))
  const tabs = screen.getAllByRole('tab')
  expect(tabs).toHaveLength(5)
  const expected: Record<string, IconName> = {
    general: 'gear',
    account: 'user',
    usage: 'gauge',
    agy: 'lock',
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
