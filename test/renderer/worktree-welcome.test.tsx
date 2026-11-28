import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Welcome } from '../../src/renderer/src/components/Welcome'
import { GeneralSection } from '../../src/renderer/src/settings/GeneralSection'
import { DEFAULT_SETTINGS } from '../../src/shared/app-settings'
import type { HostBroadcast } from '../../src/shared/ipc-contract'
import { fakeApi } from './helpers'

const REPO = {
  repo: {
    kind: 'repo' as const,
    root: 'C:\\proj',
    commonDir: 'C:\\proj\\.git',
    branch: 'dev',
    head: 'abc'
  },
  defaultBranch: 'main',
  branches: { defaultBranch: 'main', local: ['main', 'dev'], remote: [] }
}

function setup(info: unknown = REPO, prefs: Record<string, { on: boolean; source?: string }> = {}) {
  const api = fakeApi()
  api.repoInfo.mockResolvedValue(info)
  let push: (e: HostBroadcast) => void = () => {}
  api.onHost.mockImplementation((cb: (e: HostBroadcast) => void) => {
    push = cb
    return () => {}
  })
  localStorage.setItem('welcome.lastFolder', 'C:\\proj')
  const onCreated = vi.fn()
  render(<Welcome api={api} onCreated={onCreated} worktreePrefs={prefs} />)
  return { api, onCreated, push: (e: HostBroadcast) => act(async () => push(e)) }
}

const wt = (
  step: 'check' | 'exclude' | 'add' | 'checkout' | 'include' | 'done',
  state: 'running' | 'done' | 'failed' | 'cancelled',
  extra: { error?: string; truncated?: boolean } = {}
): HostBroadcast => ({ type: 'worktree', id: 'wt1', step, state, ...extra })

test('toggle appears only for repos', async () => {
  const a = setup({ repo: { kind: 'not_repo' }, defaultBranch: null, branches: null })
  await waitFor(() => expect(a.api.repoInfo).toHaveBeenCalledWith('C:\\proj'))
  expect(screen.queryByRole('switch', { name: 'Worktree' })).toBeNull()
})

test('for a repo the switch is off and the source branch defaults to the default branch', async () => {
  setup()
  const sw = await screen.findByRole('switch', { name: 'Worktree' })
  expect(sw).not.toBeChecked()
  expect(screen.queryByRole('combobox', { name: 'Source branch' })).toBeNull()
  await userEvent.click(sw)
  expect(screen.getByRole('combobox', { name: 'Source branch' })).toHaveValue('main')
})

test('remembers the choice per repo', async () => {
  const { api } = setup()
  await userEvent.click(await screen.findByRole('switch', { name: 'Worktree' }))
  expect(api.updateSettings).toHaveBeenCalledWith({
    git: { worktreeByRepo: { 'C:\\proj': { on: true, source: 'main' } } }
  })
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Source branch' }), 'dev')
  expect(api.updateSettings).toHaveBeenLastCalledWith({
    git: { worktreeByRepo: { 'C:\\proj': { on: true, source: 'dev' } } }
  })
})

test('a remembered choice is restored', async () => {
  setup(REPO, { 'C:\\proj': { on: true, source: 'dev' } })
  expect(await screen.findByRole('switch', { name: 'Worktree' })).toBeChecked()
  expect(screen.getByRole('combobox', { name: 'Source branch' })).toHaveValue('dev')
})

test('sending with worktree on creates the worktree first, then the session in it', async () => {
  const { api, onCreated, push } = setup(REPO, { 'C:\\proj': { on: true, source: 'main' } })
  const calls: string[] = []
  let finish: (v: { id: string; cwd: string }) => void = () => {}
  api.createWorktree.mockImplementation(
    () =>
      new Promise((r) => {
        calls.push('create')
        finish = r
      })
  )
  api.newSession.mockImplementation(async (cwd: string) => {
    calls.push(`new ${cwd}`)
    return { sessionId: 's9', configOptions: [] }
  })
  api.attachWorktreeSession.mockImplementation(async (id: string, sid: string) => {
    calls.push(`attach ${id} ${sid}`)
  })
  api.send.mockImplementation(async (_id: string, t: string) => {
    calls.push(`send ${t}`)
    return 'sent'
  })
  await screen.findByRole('switch', { name: 'Worktree' })
  await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), 'hello{Enter}')
  await waitFor(() => expect(calls).toEqual(['create']))
  expect(api.createWorktree).toHaveBeenCalledWith({
    folder: 'C:\\proj',
    sourceBranch: 'main',
    firstMessage: 'hello'
  })
  await push(wt('check', 'running'))
  expect(screen.getByRole('status')).toHaveTextContent('Checking the repository')
  await push(wt('check', 'done'))
  await push(wt('add', 'running'))
  expect(screen.getByRole('status')).toHaveTextContent('Creating branch and worktree')
  await push(wt('checkout', 'running'))
  expect(screen.getByRole('status')).toHaveTextContent('Checking out files')
  await push(wt('include', 'running'))
  expect(screen.getByRole('status')).toHaveTextContent('.worktreeinclude')
  await push(wt('include', 'done', { truncated: true }))
  await act(async () => finish({ id: 'wt1', cwd: 'C:\\wt\\wt1' }))
  await waitFor(() => expect(calls).toContain('send hello'))
  expect(calls).toEqual(['create', 'new C:\\wt\\wt1', 'attach wt1 s9', 'send hello'])
  expect(onCreated).toHaveBeenCalledWith(expect.anything(), 'C:\\wt\\wt1')
})

test('stop cancels the worktree and keeps the draft', async () => {
  const { api, push } = setup(REPO, { 'C:\\proj': { on: true, source: 'main' } })
  let fail: (e: Error) => void = () => {}
  api.createWorktree.mockImplementation(() => new Promise((_r, rej) => (fail = rej)))
  await screen.findByRole('switch', { name: 'Worktree' })
  await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), 'keep me{Enter}')
  await push(wt('add', 'running'))
  await userEvent.click(screen.getByRole('button', { name: 'Stop' }))
  expect(api.cancelWorktree).toHaveBeenCalledWith('wt1')
  await act(async () => fail(new Error('cancelled')))
  await waitFor(() => expect(screen.getByRole('textbox', { name: 'Message' })).toBeEnabled())
  expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('keep me')
  expect(api.newSession).not.toHaveBeenCalled()
})

test('a failed worktree shows the reason and keeps the draft', async () => {
  const { api, push } = setup(REPO, { 'C:\\proj': { on: true, source: 'main' } })
  let fail: (e: Error) => void = () => {}
  api.createWorktree.mockImplementation(() => new Promise((_r, rej) => (fail = rej)))
  await screen.findByRole('switch', { name: 'Worktree' })
  await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), 'try{Enter}')
  await push(wt('add', 'failed', { error: 'branch already exists' }))
  await act(async () => fail(new Error('branch already exists')))
  const alert = await screen.findByRole('alert')
  expect(alert).toHaveTextContent('branch already exists')
  expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('try')
  expect(api.newSession).not.toHaveBeenCalled()
})

test('settings Git section: prefix, location and the .worktreeinclude note', async () => {
  const api = fakeApi()
  const updateSettings = vi.fn(async () => {})
  const host = {
    settings: DEFAULT_SETTINGS,
    updateSettings,
    loaded: true,
    agent: { info: null, loggedOut: false },
    cli: {},
    refreshCli: vi.fn()
  }
  render(<GeneralSection host={host as never} configOptions={[]} api={api} />)
  const prefix = screen.getByRole('textbox', { name: 'Branch prefix' })
  expect(prefix).toHaveValue('agy')
  await userEvent.clear(prefix)
  await userEvent.type(prefix, 'x')
  expect(updateSettings).toHaveBeenLastCalledWith({
    git: { ...DEFAULT_SETTINGS.git, branchPrefix: 'x' }
  })
  const where = screen.getByRole('combobox', { name: 'Worktree location' })
  expect(within(where).getByRole('option', { name: 'Inside the project' })).toBeInTheDocument()
  api.pickFolder.mockResolvedValue('D:\\wts')
  await userEvent.selectOptions(where, 'custom')
  await waitFor(() =>
    expect(updateSettings).toHaveBeenLastCalledWith({
      git: { ...DEFAULT_SETTINGS.git, worktreeRoot: 'D:\\wts' }
    })
  )
  expect(screen.getByText(/GEMINI\.md/)).toHaveTextContent('.worktreeinclude')
})
