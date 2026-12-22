import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '../../src/renderer/src/App'
import { useDevDock } from '../../src/renderer/src/components/dev-dock'
import { WorkspaceTools } from '../../src/renderer/src/components/WorkspaceTools'
import { TextEditor } from '../../src/renderer/src/components/TextEditor'
import { ScheduleEntry, ScheduleMessage } from '../../src/renderer/src/components/ScheduleActions'
import { ScheduleContext } from '../../src/renderer/src/components/schedule-context'
import { closeDraft, drafts } from '../../src/renderer/src/components/editor-drafts'
import { fakeApi, turn1View } from './helpers'
import { I18nProvider } from '../../src/renderer/src/I18nProvider'
import type { DevAction } from '../../src/shared/dev-workspace'
import type { HostBroadcast } from '../../src/shared/ipc-contract'
import type { ConfigOption } from '../../src/shared/types'
import type { WorkAction, WorkState } from '../../src/shared/work'
function setup(opts?: {
  lang?: 'en' | 'zh'
  catalogOptions?: ConfigOption[]
  view?: ReturnType<typeof turn1View>
}) {
  const api = fakeApi()
  const user = userEvent.setup()
  const view = opts?.view ?? turn1View()
  const onDiff = vi.fn(),
    onActivate = vi.fn()
  const lang = opts?.lang ?? 'en'
  function Layout() {
    const dock = useDevDock(api, 's1')
    return (
      <I18nProvider initial={lang}>
        <button onClick={() => dock.open({ key: 'tasks', kind: 'tasks' })}>Show tasks</button>
        {dock.active && (
          <WorkspaceTools
            dock={dock}
            view={view}
            catalogOptions={opts?.catalogOptions}
            onDiff={onDiff}
            onActivate={onActivate}
          >
            {null}
          </WorkspaceTools>
        )}
      </I18nProvider>
    )
  }
  const ui = render(<Layout />)
  const button = (name: string) => screen.getByRole('button', { name })
  const add = async (name: string) => {
    await user.click(button('New tab'))
    await user.click(screen.getByRole('menuitem', { name }))
  }
  return {
    api,
    user,
    button,
    add,
    onDiff,
    onActivate,
    unmount: ui.unmount,
    open: () => user.click(button('Show tasks'))
  }
}
const base: WorkState = { runs: [], sessions: [], schedules: [], findings: [] }
test('scheduling messages protects drafts across tab switches and confirms replacement', async () => {
  const api = fakeApi()
  const user = userEvent.setup()
  function Layout({ id }: { id: string }) {
    const dock = useDevDock(api, id)
    return (
      <ScheduleContext.Provider value={{ dock, rows: [], select: vi.fn() }}>
        <ScheduleEntry />
        <ScheduleMessage text="Review the changes" />
        {dock.active && (
          <WorkspaceTools
            key={id}
            dock={dock}
            view={turn1View()}
            onDiff={vi.fn()}
            onActivate={vi.fn()}
          >
            {null}
          </WorkspaceTools>
        )}
      </ScheduleContext.Provider>
    )
  }
  const view = render(<Layout id="s1" />)
  const action = (name: string) => screen.getByRole('button', { name })
  await user.click(action('Schedule this'))
  const prompt = () => screen.getByLabelText('Prompt')
  expect(prompt()).toHaveValue('Review the changes')
  await user.type(prompt(), ' tomorrow')
  await user.click(action('Scheduled tasks'))
  view.rerender(<Layout id="s2" />)
  await user.click(action('Scheduled tasks'))
  expect(screen.getByText('No scheduled tasks')).toBeInTheDocument()
  view.rerender(<Layout id="s1" />)
  await user.click(action('Scheduled tasks'))
  expect(prompt()).toHaveValue('Review the changes tomorrow')
  await user.click(action('Schedule this'))
  expect(screen.getByRole('dialog')).toHaveTextContent('Replace the current draft?')
  await user.keyboard('{Escape}')
  expect(prompt()).toHaveValue('Review the changes tomorrow')
  await user.click(action('Schedule this'))
  await user.click(action('Replace draft'))
  expect(prompt()).toHaveValue('Review the changes')
  await user.click(screen.getByRole('radio', { name: 'Weekly' }))
  fireEvent.change(screen.getByLabelText('Local time'), { target: { value: '10:30' } })
  await user.click(screen.getByRole('radio', { name: 'Cron' }))
  const expr = screen.getByPlaceholderText('0 9 * * 1-5')
  expect(expr).toHaveValue('30 10 * * 1')
  await user.clear(expr)
  await user.type(expr, '0 10 * * * *')
  expect(action('Save')).toBeDisabled()
  expect(api.work).not.toHaveBeenCalledWith('s1', expect.objectContaining({ kind: 'save' }))
})
test('compact task actions appear only on demand, stop targets the child, tabs close independently', async () => {
  const { api, user, open, button, add } = setup()
  api.work.mockResolvedValue({
    ...base,
    runs: [
      {
        id: 'child',
        title: 'Check width',
        status: 'running',
        output: 'testing widths',
        time: Date.now() - 4000
      }
    ]
  })
  await open()
  const row = await screen.findByText('Check width')
  expect(row.closest('summary')?.querySelector('button')).toBeNull()
  expect(screen.queryByText('Stop')).toBeNull()
  await user.click(row)
  await user.click(button('Check width actions'))
  await user.click(button('Stop'))
  expect(api.work).toHaveBeenCalledWith('s1', { kind: 'stop', id: 'child' })
  await add('Plan')
  await add('Plan')
  expect(screen.getAllByRole('tab')).toHaveLength(2)
  await user.click(button('Close Plan'))
  expect(screen.getByRole('tab', { name: 'Background tasks' })).toHaveAttribute(
    'aria-selected',
    'true'
  )
  await user.click(button('Close Background tasks'))
  expect(screen.queryByRole('tablist')).toBeNull()
})
test('schedules default to disabled, review locations open changes without starting a fix', async () => {
  const { api, user, open, button, add, onDiff } = setup()
  api.work.mockResolvedValue({
    ...base,
    reported: true,
    reviewId: 'r',
    findings: [{ title: 'Bug', severity: 'high', file: 'f.ts', line: 3, detail: 'Wrong sign' }]
  })
  await open()
  await add('Scheduled tasks')
  await user.click(button('New task'))
  await user.type(screen.getByLabelText('Name'), 'Daily')
  await user.type(screen.getByLabelText('Prompt'), 'Review')
  expect(screen.getByLabelText('Enable schedule')).not.toBeChecked()
  await user.click(button('Save'))
  expect(api.work).toHaveBeenCalledWith(
    's1',
    expect.objectContaining({
      kind: 'save',
      value: expect.objectContaining({
        enabled: false,
        cron: '0 9 * * *',
        mode: 'default',
        mcp: []
      })
    })
  )
  await add('Code review')
  await user.click(await screen.findByRole('button', { name: 'f.ts:3' }))
  expect(onDiff).toHaveBeenCalledWith('f.ts')
  expect(api.work).not.toHaveBeenCalledWith('s1', expect.objectContaining({ kind: 'fix' }))
})
test('editor retains a conflicted draft across unmount and requires explicit discard', async () => {
  const api = fakeApi()
  api.dev.mockImplementation(async (_id: string, a: DevAction) => {
    if (a.kind === 'saveFile') throw Error('DEV_CONFLICT')
    return { terminals: [], file: { path: 'f.ts', text: 'old', revision: 'v1' } }
  })
  const mount = () => render(<TextEditor id="s1" path="f.ts" api={api} onPreview={vi.fn()} />)
  const ui = mount()
  const editor = await screen.findByLabelText('Edit file')
  fireEvent.change(editor, { target: { value: 'new' } })
  fireEvent.keyDown(editor, { ctrlKey: true, key: 's' })
  expect(await screen.findByRole('alert')).toHaveTextContent('changed on disk')
  ui.unmount()
  mount()
  await waitFor(() => expect(screen.getByLabelText('Edit file')).toHaveValue('new'))
  const ask = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  try {
    expect(closeDraft('s1', 'f.ts', false)).toBe(false)
    expect(closeDraft('s1', 'f.ts', false)).toBe(true)
    expect(drafts.size).toBe(0)
  } finally {
    ask.mockRestore()
  }
})

test('Swarm timeline requests the selected opaque key and moves between frames', async () => {
  const { user, api, open, add } = setup()
  const swarm = {
    title: 'UI QA',
    headline: '',
    phase: '',
    members: [],
    threads: [],
    attention: [],
    posts: [],
    screenshots: [
      { agent: 'a', key: '1', caption: 'First' },
      { agent: 'b', key: '2', caption: 'Last' }
    ]
  }
  api.work.mockImplementation(async (_id, a) => ({
    ...base,
    swarm: {
      ...swarm,
      image: a.kind === 'list' && a.screenshot ? 'data:image/png;base64,AAA=' : undefined
    }
  }))
  await open()
  await add('Parallel work')
  expect(await screen.findByRole('img', { name: 'Last' })).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: /First/ }))
  expect(await screen.findByRole('img', { name: 'First' })).toBeInTheDocument()
  expect(api.work).toHaveBeenCalledWith('s1', { kind: 'list', swarm: true, screenshot: '1' })
})

test.each(['en', 'zh'] as const)(
  'WorkPanel localizes unavailable-model errors (%s) with the model ID',
  async (lang) => {
    const retiredSchedule = {
      id: 'sch-1',
      parent: 's1',
      cwd: 'C:\\work\\proj',
      name: 'Daily check',
      prompt: 'Review',
      cron: '0 9 * * *',
      next: Date.now() + 3600000,
      enabled: true,
      catchUp: false,
      model: 'claude-sonnet-4-6',
      mode: 'default' as const,
      history: []
    }
    const { api, user, open } = setup({ lang })
    api.work.mockImplementation(async (_id: string, a: WorkAction) => {
      if (a.kind === 'run')
        throw Error(
          "Error invoking remote method 'agy:invoke': Error: WORK_MODEL_UNAVAILABLE:claude-sonnet-4-6"
        )
      return { ...base, schedules: [retiredSchedule] }
    })
    await open()
    await user.click(screen.getByRole('button', { name: lang === 'zh' ? '新建标签页' : 'New tab' }))
    await user.click(
      screen.getByRole('menuitem', { name: lang === 'zh' ? '定时任务' : 'Scheduled tasks' })
    )
    await user.click(
      await screen.findByRole('button', { name: lang === 'zh' ? '立即运行' : 'Run now' })
    )
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('claude-sonnet-4-6')
    expect(alert).toHaveTextContent(lang === 'zh' ? '重新选择' : /reselect/i)
  }
)

test('SchedulesPanel uses live Runtime Catalog over stale view options, highlights retired model, and clears warning on reselect', async () => {
  const staleView = {
    ...turn1View(),
    configOptions: [
      {
        id: 'model',
        name: 'Model',
        currentValue: 'claude-sonnet-4-6',
        options: [
          { value: 'claude-sonnet-4-6', name: 'Claude Sonnet 4.6' },
          { value: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen' }
        ]
      }
    ]
  }
  const liveCatalog: ConfigOption[] = [
    {
      id: 'model',
      name: 'Model',
      currentValue: 'gemini-4-hydrogen',
      options: [{ value: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen' }]
    }
  ]
  const row = {
    id: 'sch-retired',
    parent: 's1',
    cwd: 'C:\\work\\proj',
    name: 'Daily regression',
    prompt: 'Run suite',
    cron: '0 9 * * *',
    next: Date.now() + 3600000,
    enabled: true,
    catchUp: false,
    model: 'claude-sonnet-4-6',
    mode: 'default' as const,
    history: []
  }
  const { api, user, open, add, button } = setup({
    lang: 'en',
    view: staleView,
    catalogOptions: liveCatalog
  })
  api.work.mockResolvedValue({ ...base, schedules: [row] })
  await open()
  await add('Scheduled tasks')
  await user.click(await screen.findByRole('button', { name: 'Edit' }))

  // Automatically shows non-color badge + open model section + aria-invalid/aria-describedby + explicit option.
  expect(screen.getByText('Model unavailable')).toBeInTheDocument()
  const modelSelect = screen.getByLabelText(/Model/)
  expect(modelSelect).toBeVisible()
  expect(modelSelect).toHaveAttribute('aria-invalid', 'true')
  const errId = modelSelect.getAttribute('aria-describedby')
  expect(errId).toBeTruthy()
  const errEl = document.getElementById(errId!)
  expect(errEl).toHaveAttribute('role', 'alert')
  expect(errEl).toHaveTextContent('claude-sonnet-4-6')
  expect(
    screen.getByRole('option', { name: 'claude-sonnet-4-6 (unavailable)' })
  ).toBeInTheDocument()
  expect(modelSelect).toHaveValue('claude-sonnet-4-6')

  // Selecting a live model clears warning immediately and saves cleanly.
  await user.selectOptions(modelSelect, 'gemini-4-hydrogen')
  expect(modelSelect).toHaveAttribute('aria-invalid', 'false')
  expect(modelSelect).not.toHaveAttribute('aria-describedby')
  expect(screen.queryByText('Model unavailable')).toBeNull()
  expect(screen.queryByRole('option', { name: 'claude-sonnet-4-6 (unavailable)' })).toBeNull()
  await user.click(button('Save'))
  expect(api.work).toHaveBeenCalledWith(
    's1',
    expect.objectContaining({
      kind: 'save',
      id: 'sch-retired',
      value: expect.objectContaining({ model: 'gemini-4-hydrogen' })
    })
  )
})

test('App feeds live Runtime Catalog broadcasts into SchedulesPanel', async () => {
  const api = fakeApi()
  const user = userEvent.setup()
  const listeners: ((e: HostBroadcast) => void)[] = []
  api.onHost.mockImplementation((cb: (e: HostBroadcast) => void) => {
    listeners.push(cb)
    return () => {}
  })
  const staleInit = {
    sessionId: 's1',
    configOptions: [
      {
        id: 'model',
        name: 'Model',
        currentValue: 'claude-sonnet-4-6',
        options: [
          { value: 'claude-sonnet-4-6', name: 'Claude Sonnet 4.6' },
          { value: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen' }
        ]
      }
    ]
  }
  api.listSessions.mockResolvedValue([
    { sessionId: 's1', title: 'Main', cwd: 'C:\\work\\proj', source: 'app' }
  ])
  api.loadSession.mockResolvedValue(staleInit)
  api.runtimeCatalog.mockResolvedValue({
    configOptions: [
      {
        id: 'model',
        name: 'Model',
        currentValue: 'gemini-4-hydrogen',
        options: [{ value: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen' }]
      }
    ],
    fetchedAt: Date.now()
  })
  api.work.mockResolvedValue({
    ...base,
    schedules: [
      {
        id: 'sch-live',
        parent: 's1',
        cwd: 'C:\\work\\proj',
        name: 'Audit',
        prompt: 'Check',
        cron: '0 9 * * *',
        next: Date.now() + 3600000,
        enabled: true,
        catchUp: false,
        model: 'claude-sonnet-4-6',
        mode: 'default',
        history: []
      }
    ]
  })
  await api.updateSettings({ lang: 'zh' })
  render(<App api={api} />)
  await user.click(await screen.findByText('Main'))
  await user.click(await screen.findByRole('button', { name: '工具' }))
  await user.click(screen.getByRole('button', { name: '新建标签页' }))
  await user.click(screen.getByRole('menuitem', { name: '定时任务' }))
  await user.click(await screen.findByRole('button', { name: '编辑' }))
  expect(screen.getByText('模型不可用')).toBeInTheDocument()
  expect(screen.getByRole('option', { name: 'claude-sonnet-4-6（已不可用）' })).toBeInTheDocument()
})

test.each(['en', 'zh'] as const)(
  'SchedulesPanel run history shows localized unavailable-model error (%s) and focuses model select on Reselect',
  async (lang) => {
    const viewWithLiveModel = {
      ...turn1View(),
      configOptions: [
        {
          id: 'model',
          name: 'Model',
          currentValue: 'gemini-4-hydrogen',
          options: [{ value: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen' }]
        }
      ]
    }
    const row = {
      id: 'sch-hist',
      parent: 's1',
      cwd: 'C:\\work\\proj',
      name: 'Nightly audit',
      prompt: 'Check',
      cron: '0 9 * * *',
      next: Date.now() + 3600000,
      enabled: true,
      catchUp: false,
      model: 'claude-sonnet-4-6',
      mode: 'default' as const,
      history: [
        {
          time: Date.now() - 120000,
          status: 'failed',
          error: 'WORK_MODEL_UNAVAILABLE',
          model: 'claude-sonnet-4-6'
        },
        {
          time: Date.now() - 86400000,
          status: 'done'
        }
      ]
    }
    // Empty catalogOptions forces fallback to view.configOptions.
    const { api, user, open } = setup({ lang, view: viewWithLiveModel, catalogOptions: [] })
    api.work.mockResolvedValue({ ...base, schedules: [row] })
    await open()
    await user.click(screen.getByRole('button', { name: lang === 'zh' ? '新建标签页' : 'New tab' }))
    await user.click(
      screen.getByRole('menuitem', { name: lang === 'zh' ? '定时任务' : 'Scheduled tasks' })
    )
    await user.click(await screen.findByText(lang === 'zh' ? '执行记录' : 'Run history'))
    expect(
      screen.getByText(lang === 'zh' ? '运行已中止：模型不可用' : 'Aborted: model unavailable')
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        lang === 'zh'
          ? '指定模型 claude-sonnet-4-6 已下线或更名，未消耗配额，请重新选择可用模型。'
          : 'Configured model claude-sonnet-4-6 was retired or renamed (zero quota spent). Please select an available model.'
      )
    ).toBeInTheDocument()
    expect(screen.getByText(/WORK_MODEL_UNAVAILABLE:\s*claude-sonnet-4-6/)).toBeInTheDocument()
    expect(screen.getByText(lang === 'zh' ? '已完成' : 'done')).toBeInTheDocument()

    await user.click(
      screen.getByRole('button', { name: lang === 'zh' ? '重选模型' : 'Reselect model' })
    )
    const modelSelect = screen.getByLabelText(lang === 'zh' ? /模型/ : /Model/)
    expect(modelSelect).toBeVisible()
    expect(modelSelect).toHaveFocus()
    expect(modelSelect).toHaveAttribute('aria-invalid', 'true')
  }
)
