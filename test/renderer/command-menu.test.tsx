import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '../../src/renderer/src/App'
import { CommandMenu, type Command } from '../../src/renderer/src/components/CommandMenu'
import { UxStudyContext } from '../../src/renderer/src/ux-study-context'
import { fakeApi, fx } from './helpers'

test('CommandMenu supports fuzzy matching, groups, subtitles, shortcut hints, and keyboard toggling', async () => {
  const ran: string[] = []
  const actions: Command[] = [
    {
      id: 'new',
      group: 'Actions',
      label: 'New session',
      shortcut: 'Ctrl+N',
      terms: 'create fresh',
      run: () => ran.push('new')
    },
    {
      id: 'm1',
      group: 'Models',
      label: 'Gemini 4 Hydrogen',
      subtitle: 'Current',
      terms: 'model gemini',
      run: () => ran.push('m1')
    },
    {
      id: 'set-usage',
      group: 'Settings',
      label: 'Settings · Usage',
      terms: 'quota usage',
      run: () => ran.push('set-usage')
    }
  ]

  render(<CommandMenu actions={actions} />)
  // Open via Ctrl+K
  await userEvent.keyboard('{Control>}k{/Control}')
  const dialog = screen.getByRole('dialog', { name: 'Command palette' })
  expect(dialog).toBeVisible()
  expect(within(dialog).getByText('Ctrl+N')).toBeInTheDocument()
  expect(within(dialog).getByText('Current')).toBeInTheDocument()
  expect(within(dialog).getByRole('group', { name: 'Models' })).toBeInTheDocument()

  // Fuzzy subsequence matching ("g4h" -> "Gemini 4 Hydrogen")
  const input = within(dialog).getByRole('combobox', { name: 'Search commands' })
  await userEvent.type(input, 'g4h')
  const opts = within(dialog).getAllByRole('option')
  expect(opts).toHaveLength(1)
  expect(opts[0]).toHaveTextContent('Gemini 4 Hydrogen')
  await userEvent.keyboard('{Enter}')
  expect(ran).toEqual(['m1'])
  expect(screen.queryByRole('dialog', { name: 'Command palette' })).toBeNull()

  // Ctrl+K toggles closed when already open
  await userEvent.keyboard('{Control>}k{/Control}')
  expect(screen.getByRole('dialog', { name: 'Command palette' })).toBeVisible()
  await userEvent.keyboard('{Control>}k{/Control}')
  expect(screen.queryByRole('dialog', { name: 'Command palette' })).toBeNull()

  // ArrowDown + Enter selects second matching action
  await userEvent.keyboard('{Control>}k{/Control}')
  await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}')
  expect(ran).toEqual(['m1', 'set-usage'])
})

test('App mounts CommandMenu unconditionally and indexes sessions, Runtime Catalog options (no Full Access), tools, and settings', async () => {
  const api = fakeApi()
  const init = fx('session-new.json')
  api.listSessions.mockResolvedValue([
    { sessionId: 's1', title: 'Parser Fix', cwd: 'C:\\repo\\alpha' },
    { sessionId: 's2', title: 'Docs Update', cwd: 'D:\\repo\\beta' }
  ])
  api.loadSession.mockImplementation(async (id: string) => ({
    sessionId: id,
    configOptions: init.configOptions
  }))
  api.runtimeCatalog.mockResolvedValue({
    configOptions: init.configOptions,
    fetchedAt: Date.now()
  })

  // Render explicitly with UxStudyContext=false to prove it is no longer gated behind uxStudy.
  render(
    <UxStudyContext.Provider value={false}>
      <App api={api} />
    </UxStudyContext.Provider>
  )

  await userEvent.click(await screen.findByRole('button', { name: 'Parser Fix' }))
  await waitFor(() => expect(api.loadSession).toHaveBeenCalledWith('s1', 'C:\\repo\\alpha'))

  // Open omni palette with Ctrl+K
  await userEvent.keyboard('{Control>}k{/Control}')
  const dialog = screen.getByRole('dialog', { name: 'Command palette' })
  const input = within(dialog).getByRole('combobox', { name: 'Search commands' })

  // Never offers silent Full Access switching.
  expect(within(dialog).queryByText(/Full access/i)).toBeNull()

  // Shortcut hints visible on core actions and settings.
  expect(within(dialog).getByText('Ctrl+N')).toBeInTheDocument()
  expect(within(dialog).getByText('Ctrl+Shift+D')).toBeInTheDocument()
  expect(within(dialog).getByText('Ctrl+,')).toBeInTheDocument()

  // Session jump loads unloaded session.
  await userEvent.type(input, 'Docs Update')
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(api.loadSession).toHaveBeenCalledWith('s2', 'D:\\repo\\beta'))

  // Runtime Catalog model/thinking/mode switch on active session.
  await userEvent.keyboard('{Control>}k{/Control}')
  const input2 = screen.getByRole('combobox', { name: 'Search commands' })
  await userEvent.type(input2, 'Plan')
  const planOpt = screen.getAllByRole('option').find((el) => /Plan/i.test(el.textContent ?? ''))
  expect(planOpt).toBeTruthy()
  await userEvent.click(planOpt!)
  expect(api.setConfig).toHaveBeenCalledWith('s2', 'mode', 'plan')

  // Workspace tools jump.
  await userEvent.keyboard('{Control>}k{/Control}')
  await userEvent.type(screen.getByRole('combobox', { name: 'Search commands' }), 'terminal')
  await userEvent.keyboard('{Enter}')
  expect(await screen.findByRole('region', { name: 'Integrated terminal' })).toBeInTheDocument()

  // Settings section jump.
  await userEvent.keyboard('{Control>}k{/Control}')
  await userEvent.type(screen.getByRole('combobox', { name: 'Search commands' }), 'Settings About')
  await userEvent.keyboard('{Enter}')
  expect(await screen.findByRole('tab', { name: 'About', selected: true })).toBeInTheDocument()
})
