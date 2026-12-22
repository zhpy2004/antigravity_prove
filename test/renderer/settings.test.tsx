import { act, render, screen, within } from '@testing-library/react'
import type { HostBroadcast } from '../../src/shared/ipc-contract'
import userEvent from '@testing-library/user-event'
import App from '../../src/renderer/src/App'
import { fakeApi, fx } from './helpers'

const OPTIONS = fx('session-new.json').configOptions

async function openSession(api = fakeApi()): Promise<ReturnType<typeof fakeApi>> {
  api.listSessions.mockResolvedValue([{ sessionId: 's1', title: 'Probe', cwd: 'C:\\w' }])
  api.loadSession.mockResolvedValue({ sessionId: 's1', configOptions: [] })
  render(<App api={api} />)
  await userEvent.click(await screen.findByRole('button', { name: 'Probe' }))
  return api
}

test('the sidebar Settings button opens the settings page in place of the chat; Esc returns', async () => {
  await openSession()
  expect(screen.getByRole('textbox', { name: 'Message' })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Settings' }))
  expect(screen.getByRole('tablist', { name: 'Settings' })).toBeInTheDocument()
  expect(screen.queryByRole('textbox', { name: 'Message' })).toBeNull()
  expect(screen.queryByText(/^Context/)).toBeNull() // rail hidden
  expect(screen.getByRole('navigation', { name: 'Sessions' })).toBeInTheDocument()
  await userEvent.keyboard('{Escape}')
  expect(screen.queryByRole('tablist', { name: 'Settings' })).toBeNull()
  expect(screen.getByRole('textbox', { name: 'Message' })).toBeInTheDocument()
  expect(screen.getByRole('banner')).toHaveTextContent('Probe')
})

test('Ctrl+, opens settings and the Back button closes them', async () => {
  await openSession()
  await userEvent.keyboard('{Control>},{/Control}')
  expect(screen.getByRole('tablist', { name: 'Settings' })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Back' }))
  expect(screen.queryByRole('tablist', { name: 'Settings' })).toBeNull()
})

test('six sections; clicking one selects it', async () => {
  render(<App api={fakeApi()} />)
  await userEvent.click(screen.getByRole('button', { name: 'Settings' }))
  const tabs = within(screen.getByRole('tablist', { name: 'Settings' })).getAllByRole('tab')
  expect(tabs.map((t) => t.textContent)).toEqual([
    'General',
    'Account',
    'Usage',
    'agy settings',
    'Extensions',
    'About'
  ])
  expect(tabs[0]).toHaveAttribute('aria-selected', 'true')
  await userEvent.click(tabs[1])
  expect(tabs[1]).toHaveAttribute('aria-selected', 'true')
  expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', tabs[1].id)
})

test('general preferences save through updateSettings', async () => {
  const api = fakeApi()
  api.runtimeCatalog.mockResolvedValue({ configOptions: OPTIONS, fetchedAt: 1 })
  render(<App api={api} />)
  await userEvent.click(screen.getByRole('button', { name: 'Settings' }))
  expect(api.setCatalogSurface).toHaveBeenCalledWith('settings')
  await userEvent.click(screen.getByRole('switch', { name: 'Match system light and dark' }))
  expect(api.updateSettings).toHaveBeenCalledWith({ theme: 'dark' })
  expect(screen.queryByRole('combobox', { name: 'Default transcript view' })).toBeNull()
  await userEvent.selectOptions(
    await screen.findByRole('combobox', { name: 'Model' }),
    'gemini-3.8-flash'
  )
  expect(api.updateSettings).toHaveBeenCalledWith({ newSession: { model: 'gemini-3.8-flash' } })
  await userEvent.click(screen.getByRole('switch', { name: 'Agent asks a question' }))
  expect(api.updateSettings).toHaveBeenCalledWith({
    notifications: { permission: true, ask: false, turnEnd: true }
  })
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Language' }), 'zh')
  expect(api.updateSettings).toHaveBeenCalledWith({ lang: 'zh' })
  expect(await screen.findByRole('tablist', { name: '设置' })).toBeInTheDocument()
})

test('on/off preferences are toggle switches, label first', async () => {
  const api = fakeApi()
  api.runtimeCatalog.mockResolvedValue({ configOptions: OPTIONS, fetchedAt: 1 })
  render(<App api={api} />)
  await userEvent.click(screen.getByRole('button', { name: 'Settings' }))
  expect(screen.queryAllByRole('checkbox')).toEqual([])
  const switches = screen.getAllByRole('switch')
  expect(switches.length).toBeGreaterThanOrEqual(6)
  for (const s of switches) {
    expect(s).toHaveClass('switch')
    // the text comes before the switch in its row
    expect(s.parentElement?.lastElementChild).toBe(s)
  }
})

test('without a known option list the new-session pickers explain why', async () => {
  localStorage.setItem('agy.configOptions', JSON.stringify(OPTIONS))
  render(<App api={fakeApi()} />)
  await userEvent.click(screen.getByRole('button', { name: 'Settings' }))
  expect(screen.getByText('Open any session to load the model list')).toBeInTheDocument()
  expect(screen.queryByRole('combobox', { name: 'Model' })).toBeNull()
})

test('a retired saved model falls back to the live currentValue in General Settings', async () => {
  const api = fakeApi()
  await api.updateSettings({ newSession: { model: 'retired-model' } })
  const catalogWithSecondDefault = OPTIONS.map((o: { id: string; options: { value: string }[] }) =>
    o.id === 'model' ? { ...o, currentValue: o.options[1].value } : o
  )
  api.runtimeCatalog.mockResolvedValue({ configOptions: catalogWithSecondDefault, fetchedAt: 1 })
  render(<App api={api} />)
  await userEvent.click(screen.getByRole('button', { name: 'Settings' }))
  const modelSelect = await screen.findByRole('combobox', { name: 'Model' })
  const liveDefault = catalogWithSecondDefault.find(
    (o: { id: string }) => o.id === 'model'
  ).currentValue
  expect(modelSelect).toHaveValue(liveDefault)
})

test('General Settings renders unknown selectable configOptions rows, unlocalized values, and persists selections into newSession', async () => {
  const api = fakeApi()
  const catalogOptions = [
    ...OPTIONS.map((o: { id: string; options: { value: string; name: string }[] }) =>
      o.id === 'thought_level'
        ? {
            ...o,
            options: [{ value: 'none', name: 'none' }, ...o.options, { value: 'max', name: 'max' }]
          }
        : o
    ),
    {
      id: 'speed',
      name: 'speed',
      currentValue: 'standard',
      options: [
        { value: 'standard', name: 'standard' },
        { value: 'fast', name: 'fast' }
      ]
    },
    {
      id: 'reasoning_budget',
      name: '',
      currentValue: 'auto',
      options: [
        { value: 'auto', name: 'auto' },
        { value: '16k', name: '16k' }
      ]
    },
    {
      id: 'empty_dim',
      name: 'empty_dim',
      currentValue: '',
      options: []
    }
  ]
  api.runtimeCatalog.mockResolvedValue({ configOptions: catalogOptions, fetchedAt: 1 })
  render(<App api={api} />)
  await userEvent.click(screen.getByRole('button', { name: 'Settings' }))

  const thoughtSelect = await screen.findByRole('combobox', { name: 'Thinking' })
  await userEvent.selectOptions(thoughtSelect, 'max')
  expect(api.updateSettings).toHaveBeenCalledWith({ newSession: { thought_level: 'max' } })

  // Unknown dimensions render with raw name (falling back to id when name is empty).
  const speedSelect = screen.getByRole('combobox', { name: 'speed' })
  expect(speedSelect).toHaveValue('standard')
  await userEvent.selectOptions(speedSelect, 'fast')
  expect(api.updateSettings).toHaveBeenCalledWith({ newSession: { speed: 'fast' } })

  const budgetSelect = screen.getByRole('combobox', { name: 'reasoning_budget' })
  expect(budgetSelect).toHaveValue('auto')
  await userEvent.selectOptions(budgetSelect, '16k')
  expect(api.updateSettings).toHaveBeenCalledWith({ newSession: { reasoning_budget: '16k' } })

  expect(screen.queryByRole('combobox', { name: 'empty_dim' })).toBeNull()
})

test('manual refresh in General Settings refreshes Runtime Catalog while Usage section refreshes Account Quota', async () => {
  const api = fakeApi()
  api.runtimeCatalog.mockResolvedValue({ configOptions: OPTIONS, fetchedAt: 1000 })
  const withSpeed = [
    ...OPTIONS,
    {
      id: 'speed',
      name: 'speed',
      currentValue: 'standard',
      options: [
        { value: 'standard', name: 'standard' },
        { value: 'fast', name: 'fast' }
      ]
    }
  ]
  api.refreshRuntimeCatalog.mockResolvedValue({
    ok: true,
    catalog: { configOptions: withSpeed, fetchedAt: 2000 },
    usage: { ok: true, command: 'usage', data: { groups: [] }, text: '', fetchedAt: 2000 }
  })
  api.refreshAccountQuota.mockResolvedValue({
    ok: true,
    command: 'usage',
    data: { groups: [] },
    text: '',
    fetchedAt: 3000
  })
  render(<App api={api} />)
  await userEvent.click(screen.getByRole('button', { name: 'Settings' }))
  await screen.findByRole('combobox', { name: 'Model' })
  await userEvent.click(screen.getByRole('button', { name: 'Refresh catalog' }))
  expect(api.refreshRuntimeCatalog).toHaveBeenCalledTimes(1)
  expect(api.refreshAccountQuota).not.toHaveBeenCalled()
  expect(await screen.findByRole('combobox', { name: 'speed' })).toBeInTheDocument()

  await userEvent.click(screen.getByRole('tab', { name: 'Usage' }))
  await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  expect(api.refreshRuntimeCatalog).toHaveBeenCalledTimes(1)
  expect(api.refreshAccountQuota).toHaveBeenCalledWith(true)
})

test('clicking a system notification brings its session to front', async () => {
  const api = fakeApi()
  // like ipcRenderer: every subscriber gets each broadcast
  const subs: ((e: HostBroadcast) => void)[] = []
  const push = (e: HostBroadcast): void => subs.forEach((cb) => cb(e))
  api.onHost.mockImplementation((cb: (e: HostBroadcast) => void) => {
    subs.push(cb)
    return () => {}
  })
  api.listSessions.mockResolvedValue([
    { sessionId: 's1', title: 'First', cwd: 'C:\\w' },
    { sessionId: 's2', title: 'Second', cwd: 'C:\\w' }
  ])
  api.loadSession.mockImplementation(async (id: string) => ({ sessionId: id, configOptions: [] }))
  render(<App api={api} />)
  await userEvent.click(await screen.findByRole('button', { name: 'First' }))
  await userEvent.click(screen.getByRole('button', { name: 'Second' }))
  await userEvent.click(screen.getByRole('button', { name: 'Settings' }))
  act(() => push({ type: 'activate', sessionId: 's1' }))
  expect(screen.queryByRole('tablist', { name: 'Settings' })).toBeNull()
  expect(screen.getByRole('banner')).toHaveTextContent('First')
})

test('extension inventory searches each tab independently, filters sources and refreshes', async () => {
  const api = fakeApi()
  const samples: Record<string, unknown> = {
    skills: fx('agy-cli/skills.json').command.data,
    mcp: [{ name: 'docs-server', type: 'stdio', enabled: false }],
    plugins: [{ name: 'toolkit', version: '1.3', enabled: true }]
  }
  api.agyCli.mockImplementation(async (command) => ({
    ok: true,
    command,
    text: '',
    data: samples[command],
    fetchedAt: 1
  }))
  render(<App api={api} />)
  await userEvent.click(screen.getByRole('button', { name: 'Settings' }))
  await userEvent.click(screen.getByRole('tab', { name: 'Extensions' }))
  const search = () => screen.getByRole('searchbox', { name: /^Search (skills|servers|plugins)/ })
  await screen.findByText('swarm')
  expect(
    within(screen.getByRole('list', { name: 'Skills' })).getAllByRole('listitem')
  ).toHaveLength(8)
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Skill source' }), 'custom')
  expect(screen.queryByText('swarm')).toBeNull()
  expect(screen.getByText('agent-reach')).toBeInTheDocument()
  await userEvent.type(search(), 'SWARM')
  await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
  await userEvent.type(search(), 'automation')
  const tab = screen.getByRole('tab', { name: 'Skills' })
  tab.focus()
  await userEvent.keyboard('{ArrowRight}')
  expect(await screen.findByText('docs-server')).toBeInTheDocument()
  expect(screen.getByText('agyhost')).toBeInTheDocument()
  await userEvent.type(search(), 'WRAP_UP')
  expect(screen.queryByText('docs-server')).toBeNull()
  await userEvent.click(screen.getByRole('tab', { name: 'Plugins' }))
  expect(await screen.findByText('toolkit')).toBeInTheDocument()
  await userEvent.type(search(), 'missing')
  expect(screen.queryByText('toolkit')).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
  expect(screen.getByText('toolkit')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  for (const c of ['skills', 'plugins', 'mcp']) expect(api.agyCli).toHaveBeenCalledWith(c, true)
  await userEvent.click(tab)
  expect(search()).toHaveValue('automation')
})

test('a failed MCP inventory leaves the desktop host visible and offers a retry', async () => {
  const api = fakeApi()
  render(<App api={api} />)
  await userEvent.click(screen.getByRole('button', { name: 'Settings' }))
  await userEvent.click(screen.getByRole('tab', { name: 'Extensions' }))
  await userEvent.click(screen.getByRole('tab', { name: 'MCP' }))
  expect(await screen.findByText('agy could not be asked right now.')).toBeInTheDocument()
  expect(screen.getByText('agyhost')).toBeInTheDocument()
  expect(screen.queryByText('No MCP servers configured')).toBeNull()
  api.agyCli.mockImplementation(async (command) => ({
    ok: true,
    command,
    text: '',
    data: [],
    fetchedAt: 2
  }))
  await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  expect(await screen.findByText('No MCP servers configured')).toBeInTheDocument()
})

test('skills deduplicate verified path aliases, keep separate copies and search either path', async () => {
  const api = fakeApi()
  const path = 'C:\\user\\.agents\\skills\\agent-reach\\SKILL.md'
  const alias = 'C:\\user\\.gemini\\skills\\agent-reach\\SKILL.md'
  api.extension.mockResolvedValue({
    skills: [
      {
        key: 'real',
        scope: 'personal',
        enabled: true,
        name: 'agent-reach',
        description: 'Managed',
        path,
        aliases: [alias]
      }
    ]
  })
  api.agyCli.mockImplementation(async (command) => ({
    ok: true,
    command,
    text: '',
    fetchedAt: 1,
    data:
      command === 'skills'
        ? {
            skills: [
              {
                name: 'agent-reach',
                description: 'Linked',
                path: '/C:/User/.gemini/skills/agent-reach/SKILL.md',
                builtin: false
              },
              {
                name: 'agent-reach',
                description: 'Distinct',
                path: 'C:/project/.agents/skills/agent-reach/SKILL.md',
                builtin: false
              }
            ]
          }
        : []
  }))
  render(<App api={api} />)
  await userEvent.click(screen.getByRole('button', { name: 'Settings' }))
  await userEvent.click(screen.getByRole('tab', { name: 'Extensions' }))
  await screen.findByText('Distinct')
  await screen.findByText('Managed')
  expect(screen.getAllByText('agent-reach')).toHaveLength(2)
  expect(screen.queryByText('Linked')).toBeNull()
  await userEvent.type(screen.getByRole('searchbox', { name: /Search skills/ }), '.gemini')
  expect(screen.getAllByText('agent-reach')).toHaveLength(1)
  expect(screen.getByText('Managed')).toBeInTheDocument()
})
