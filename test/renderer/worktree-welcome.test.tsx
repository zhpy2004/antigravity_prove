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
const ON = { 'C:\\proj': { on: true, source: 'main' } }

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
  id: string,
  step: 'check' | 'exclude' | 'add' | 'checkout' | 'include' | 'done',
  state: 'running' | 'done' | 'failed' | 'cancelled',
  extra: { error?: string; truncated?: boolean } = {}
): HostBroadcast => ({ type: 'worktree', id, step, state, ...extra })

/** The request id the renderer chose for the n-th createWorktree call. */
const rid = (api: ReturnType<typeof fakeApi>, n = 0): string =>
  api.createWorktree.mock.calls[n][0].requestId as string

const box = (): HTMLElement => screen.getByRole('textbox', { name: 'Message' })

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
  const { api, onCreated, push } = setup(REPO, ON)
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
  await userEvent.type(box(), 'hello{Enter}')
  await waitFor(() => expect(calls).toEqual(['create']))
  expect(api.createWorktree).toHaveBeenCalledWith({
    folder: 'C:\\proj',
    sourceBranch: 'main',
    firstMessage: 'hello',
    requestId: expect.stringMatching(/^[A-Za-z0-9-]{8,64}$/)
  })
  const id = rid(api)
  await push(wt(id, 'check', 'running'))
  expect(screen.getByRole('status')).toHaveTextContent('Checking the repository')
  await push(wt(id, 'check', 'done'))
  await push(wt(id, 'add', 'running'))
  expect(screen.getByRole('status')).toHaveTextContent('Creating branch and worktree')
  await push(wt(id, 'checkout', 'running'))
  expect(screen.getByRole('status')).toHaveTextContent('Checking out files')
  await push(wt(id, 'include', 'running'))
  expect(screen.getByRole('status')).toHaveTextContent('.worktreeinclude')
  await push(wt(id, 'include', 'done', { truncated: true }))
  await act(async () => finish({ id, cwd: 'C:\\wt\\wt1' }))
  await waitFor(() => expect(calls).toContain('send hello'))
  expect(calls).toEqual(['create', 'new C:\\wt\\wt1', `attach ${id} s9`, 'send hello'])
  expect(onCreated).toHaveBeenCalledWith(expect.anything(), 'C:\\wt\\wt1')
})

test('progress from another create (another window, cleanup) is ignored', async () => {
  const { api, push } = setup(REPO, ON)
  api.createWorktree.mockImplementation(() => new Promise(() => {}))
  await screen.findByRole('switch', { name: 'Worktree' })
  await userEvent.type(box(), 'go{Enter}')
  await waitFor(() => expect(api.createWorktree).toHaveBeenCalled())
  await push(wt('someone-elses-id', 'checkout', 'running'))
  expect(screen.getByRole('status')).toHaveTextContent('Checking the repository')
  await push(wt(rid(api), 'add', 'running'))
  expect(screen.getByRole('status')).toHaveTextContent('Creating branch and worktree')
})

test('stop works before any progress arrived and keeps the draft', async () => {
  const { api } = setup(REPO, ON)
  let fail: (e: Error) => void = () => {}
  api.createWorktree.mockImplementation(() => new Promise((_r, rej) => (fail = rej)))
  await screen.findByRole('switch', { name: 'Worktree' })
  await userEvent.type(box(), 'keep me{Enter}')
  await userEvent.click(await screen.findByRole('button', { name: 'Stop' }))
  expect(api.cancelWorktree).toHaveBeenCalledWith(rid(api))
  await act(async () => fail(new Error('cancelled')))
  await waitFor(() => expect(box()).toBeEnabled())
  expect(box()).toHaveValue('keep me')
  expect(screen.queryByRole('alert')).toBeNull()
  expect(api.newSession).not.toHaveBeenCalled()
})

test('stop that arrives after the worktree was made makes no session, and the next send reuses it', async () => {
  const { api } = setup(REPO, ON)
  let finish: (v: { id: string; cwd: string }) => void = () => {}
  api.createWorktree.mockImplementation(() => new Promise((r) => (finish = r)))
  await screen.findByRole('switch', { name: 'Worktree' })
  await userEvent.type(box(), 'late{Enter}')
  await userEvent.click(await screen.findByRole('button', { name: 'Stop' }))
  await act(async () => finish({ id: rid(api), cwd: 'C:\\wt\\a' }))
  await waitFor(() => expect(box()).toBeEnabled())
  expect(api.newSession).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: 'Send' }))
  await waitFor(() => expect(api.newSession).toHaveBeenCalledWith('C:\\wt\\a'))
  expect(api.createWorktree).toHaveBeenCalledTimes(1)
})

test('a failed worktree shows the reason and keeps the draft', async () => {
  const { api, push } = setup(REPO, ON)
  let fail: (e: Error) => void = () => {}
  api.createWorktree.mockImplementation(() => new Promise((_r, rej) => (fail = rej)))
  await screen.findByRole('switch', { name: 'Worktree' })
  await userEvent.type(box(), 'try{Enter}')
  await push(wt(rid(api), 'add', 'failed', { error: 'branch already exists' }))
  await act(async () => fail(new Error('generic')))
  expect(await screen.findByRole('alert')).toHaveTextContent('branch already exists')
  expect(box()).toHaveValue('try')
  expect(api.newSession).not.toHaveBeenCalled()
})

test('when the session fails after the worktree was made, a retry reuses that worktree', async () => {
  const { api, onCreated } = setup(REPO, ON)
  api.createWorktree.mockResolvedValue({ id: 'wt-first-1', cwd: 'C:\\wt\\a' })
  api.newSession.mockRejectedValueOnce(new Error('agy down'))
  await screen.findByRole('switch', { name: 'Worktree' })
  await userEvent.type(box(), 'again{Enter}')
  expect(await screen.findByRole('alert')).toHaveTextContent('agy down')
  await waitFor(() => expect(box()).toBeEnabled())
  await userEvent.click(screen.getByRole('button', { name: 'Send' }))
  await waitFor(() => expect(onCreated).toHaveBeenCalled())
  expect(api.createWorktree).toHaveBeenCalledTimes(1)
  expect(api.newSession).toHaveBeenLastCalledWith('C:\\wt\\a')
  expect(api.attachWorktreeSession).toHaveBeenCalledWith('wt-first-1', 'new')
})

test('changing the source branch drops the leftover worktree', async () => {
  const { api } = setup(REPO, ON)
  api.createWorktree.mockResolvedValue({ id: 'wt-first-1', cwd: 'C:\\wt\\a' })
  api.newSession.mockRejectedValueOnce(new Error('agy down'))
  await screen.findByRole('switch', { name: 'Worktree' })
  await userEvent.type(box(), 'again{Enter}')
  await screen.findByRole('alert')
  await waitFor(() => expect(box()).toBeEnabled())
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Source branch' }), 'dev')
  await userEvent.click(screen.getByRole('button', { name: 'Send' }))
  await waitFor(() => expect(api.createWorktree).toHaveBeenCalledTimes(2))
  expect(api.createWorktree.mock.calls[1][0].sourceBranch).toBe('dev')
})

test('a failed attach does not block the session: it opens, the message is sent, a notice shows', async () => {
  const { api, onCreated } = setup(REPO, ON)
  api.attachWorktreeSession.mockRejectedValue(new Error('unknown worktree'))
  await screen.findByRole('switch', { name: 'Worktree' })
  await userEvent.type(box(), 'hi{Enter}')
  await waitFor(() => expect(api.send).toHaveBeenCalledWith('new', 'hi'))
  expect(onCreated).toHaveBeenCalled()
  expect(screen.getByRole('note')).toHaveTextContent('unknown worktree')
})

test('a settings save that fails is reported and the switch goes back', async () => {
  const { api } = setup()
  api.updateSettings.mockRejectedValue(new Error('disk full'))
  await userEvent.click(await screen.findByRole('switch', { name: 'Worktree' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('disk full')
  expect(screen.getByRole('switch', { name: 'Worktree' })).not.toBeChecked()
})

function gitHost(updateSettings = vi.fn(async () => {})) {
  const settings = {
    ...DEFAULT_SETTINGS,
    git: { ...DEFAULT_SETTINGS.git, worktreeByRepo: { 'C:/r': { on: true, source: 'main' } } }
  }
  return {
    updateSettings,
    host: {
      settings,
      catalogRefresh: { state: 'idle' },
      refreshCatalog: vi.fn(async () => ({ catalog: null, usage: {} as never, ok: true })),
      updateSettings
    }
  }
}

test('settings Git section: prefix, location and the .worktreeinclude note', async () => {
  const api = fakeApi()
  const { updateSettings, host } = gitHost()
  render(<GeneralSection host={host as never} configOptions={[]} api={api} />)
  const prefix = screen.getByRole('textbox', { name: 'Branch prefix' })
  expect(prefix).toHaveValue('agy')
  await userEvent.clear(prefix)
  await userEvent.type(prefix, 'x')
  await userEvent.tab()
  // only the changed key: the per-repo choices are not part of the patch
  expect(updateSettings).toHaveBeenLastCalledWith({ git: { branchPrefix: 'x' } })
  const where = screen.getByRole('combobox', { name: 'Worktree location' })
  expect(within(where).getByRole('option', { name: 'Inside the project' })).toBeInTheDocument()
  api.pickFolder.mockResolvedValue('D:\\wts')
  await userEvent.selectOptions(where, 'custom')
  await waitFor(() =>
    expect(updateSettings).toHaveBeenLastCalledWith({ git: { worktreeRoot: 'D:\\wts' } })
  )
  expect(screen.getByText(/GEMINI\.md/)).toHaveTextContent('.worktreeinclude')
})

test('an invalid branch prefix shows a hint and is not saved', async () => {
  const { updateSettings, host } = gitHost()
  render(<GeneralSection host={host as never} configOptions={[]} api={fakeApi()} />)
  const prefix = screen.getByRole('textbox', { name: 'Branch prefix' })
  await userEvent.clear(prefix)
  await userEvent.type(prefix, 'bad prefix!')
  await userEvent.tab()
  expect(screen.getByRole('alert')).toHaveTextContent(/letters, digits/)
  expect(updateSettings).not.toHaveBeenCalled()
})

test('a failed settings save from the Git section is shown', async () => {
  const { host } = gitHost(vi.fn(async () => Promise.reject(new Error('read-only'))))
  render(<GeneralSection host={host as never} configOptions={[]} api={fakeApi()} />)
  const prefix = screen.getByRole('textbox', { name: 'Branch prefix' })
  await userEvent.clear(prefix)
  await userEvent.type(prefix, 'ok')
  await userEvent.tab()
  expect(await screen.findByRole('alert')).toHaveTextContent('read-only')
})
