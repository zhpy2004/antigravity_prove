import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useDevDock } from '../../src/renderer/src/components/dev-dock'
import { WorkspaceTools } from '../../src/renderer/src/components/WorkspaceTools'
import { TextEditor } from '../../src/renderer/src/components/TextEditor'
import { ScheduleEntry, ScheduleMessage } from '../../src/renderer/src/components/ScheduleActions'
import { ScheduleContext } from '../../src/renderer/src/components/schedule-context'
import { closeDraft, drafts } from '../../src/renderer/src/components/editor-drafts'
import { fakeApi, turn1View } from './helpers'
import type { DevAction } from '../../src/shared/dev-workspace'
import type { WorkState } from '../../src/shared/work'
function setup() {
  const api = fakeApi()
  const user = userEvent.setup()
  const view = turn1View()
  const onDiff = vi.fn(),
    onActivate = vi.fn()
  function Layout() {
    const dock = useDevDock(api, 's1')
    return (
      <>
        <button onClick={() => dock.open({ key: 'tasks', kind: 'tasks' })}>Show tasks</button>
        {dock.active && (
          <WorkspaceTools dock={dock} view={view} onDiff={onDiff} onActivate={onActivate}>
            {null}
          </WorkspaceTools>
        )}
      </>
    )
  }
  render(<Layout />)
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
