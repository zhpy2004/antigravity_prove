import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ChangesCard } from '../../src/renderer/src/components/ChangesCard'
import { PrButton } from '../../src/renderer/src/components/diff/PrButton'
import { usePr } from '../../src/renderer/src/git-store'
import { I18nContext, makeI18n } from '../../src/renderer/src/i18n'
import { commitPrompt, createPrPrompt, type ActionTarget } from '../../src/shared/agent-actions'
import type { ChangesSummary, PrInfo } from '../../src/shared/git-types'
import type { HostBroadcast } from '../../src/shared/ipc-contract'
import type { SessionView } from '../../src/shared/types'
import { fakeApi, turn1View } from './helpers'

type PrResult = Awaited<ReturnType<ReturnType<typeof fakeApi>['gitPr']>>

const summary: ChangesSummary = {
  repo: { kind: 'repo', root: 'C:\\work\\proj', commonDir: 'x', branch: 'feat', head: 'abc' },
  base: {
    branch: 'main',
    ref: 'origin/main',
    mergeBase: 'abc',
    ahead: 1,
    behind: 0,
    unknown: false,
    isDefault: true
  },
  files: [],
  additions: 0,
  deletions: 0,
  dirty: true
}

const target: ActionTarget = {
  owner: 'o',
  repo: 'r',
  branch: 'feat',
  base: 'main',
  cwd: 'C:\\work\\proj',
  baseOnOrigin: true,
  onBase: false,
  branchPrefix: 'agy'
}

const ready = (over: Partial<PrResult> = {}): PrResult => ({
  gh: { installed: true, authed: true, github: { owner: 'o', repo: 'r' } },
  branch: 'feat',
  pr: null,
  pushed: false,
  dirty: true,
  ...over
})

const pr = (state: PrInfo['state'] = 'OPEN'): PrInfo => ({
  url: 'https://github.com/o/r/pull/12',
  number: 12,
  branch: 'feat',
  state
})

const baseView = (): SessionView => ({ ...turn1View(), items: [], running: false })

function Harness({
  api,
  view
}: {
  api: ReturnType<typeof fakeApi>
  view: SessionView
}): React.JSX.Element {
  const state = usePr(api, view)
  return (
    <>
      <PrButton api={api} view={view} summary={summary} branchPrefix="agy" pr={state} />
      <ChangesCard
        view={view}
        summary={summary}
        onOpenDiff={() => {}}
        pr={state.state?.pr}
        api={api}
      />
    </>
  )
}

function setup(result: PrResult | Error = ready(), lang: 'en' | 'zh' = 'en') {
  const api = fakeApi()
  if (result instanceof Error) api.gitPr.mockRejectedValue(result)
  else api.gitPr.mockResolvedValue(result)
  let host: ((e: HostBroadcast) => void) | undefined
  api.onHost.mockImplementation((cb: (e: HostBroadcast) => void) => {
    host = cb
    return () => {}
  })
  const view = baseView()
  const ui = (v: SessionView) => (
    <I18nContext.Provider value={makeI18n(lang, () => {})}>
      <Harness api={api} view={v} />
    </I18nContext.Provider>
  )
  const utils = render(ui(view))
  return {
    api,
    view,
    ui,
    rerender: (v: SessionView) => utils.rerender(ui(v)),
    emit: (e: HostBroadcast) => act(() => host?.(e))
  }
}

describe('PrButton', () => {
  test('no PR shows the split button', async () => {
    setup()
    const main = await screen.findByRole('button', { name: 'Create PR' })
    await waitFor(() => expect(main).toBeEnabled())
    await userEvent.click(screen.getByRole('button', { name: 'More ways to create a PR' }))
    const draft = screen.getByRole('menuitem', { name: /Create draft PR/ })
    const manual = screen.getByRole('menuitem', { name: 'Manually create PR' })
    expect(within(draft).getByText('Sends a message to the agent and uses quota')).toBeVisible()
    expect(within(manual).queryByText(/uses quota/)).toBeNull()
  })

  test('create PR sends the prompt, draft too', async () => {
    const s = setup()
    const main = await screen.findByRole('button', { name: 'Create PR' })
    await waitFor(() => expect(main).toBeEnabled())
    await userEvent.click(main)
    expect(s.api.send).toHaveBeenLastCalledWith('s1', createPrPrompt(target, { draft: false }))

    await userEvent.click(screen.getByRole('button', { name: 'More ways to create a PR' }))
    await userEvent.click(screen.getByRole('menuitem', { name: /Create draft PR/ }))
    expect(s.api.send).toHaveBeenLastCalledWith('s1', createPrPrompt(target, { draft: true }))
    expect(screen.queryByRole('menu')).toBeNull()
  })

  test('the target uses a missing GitHub remote and the base on the current branch', async () => {
    const api = fakeApi()
    api.gitPr.mockResolvedValue(
      ready({ gh: { installed: true, authed: true, github: null }, branch: 'main' })
    )
    const view = baseView()
    render(
      <I18nContext.Provider value={makeI18n('en', () => {})}>
        <Harness api={api} view={view} />
      </I18nContext.Provider>
    )
    const main = await screen.findByRole('button', { name: 'Create PR' })
    await waitFor(() => expect(main).toBeEnabled())
    await userEvent.click(main)
    expect(api.send).toHaveBeenCalledWith(
      's1',
      createPrPrompt(
        { ...target, owner: null, repo: null, branch: 'main', onBase: true },
        { draft: false }
      )
    )
  })

  test('a remote compare base is sent as the plain branch name', async () => {
    const api = fakeApi()
    const view = baseView()
    const state = {
      gh: { installed: true, authed: true, github: { owner: 'o', repo: 'r' } },
      branch: 'feat',
      pr: null,
      pushed: false,
      dirty: true
    } as PrResult
    const remote: ChangesSummary = {
      ...summary,
      base: { ...summary.base!, branch: 'origin/develop', ref: 'origin/develop' }
    }
    render(
      <I18nContext.Provider value={makeI18n('en', () => {})}>
        <PrButton api={api} view={view} summary={remote} branchPrefix="agy" pr={{ state }} />
      </I18nContext.Provider>
    )
    await userEvent.click(screen.getByRole('button', { name: 'Create PR' }))
    expect(api.send).toHaveBeenCalledWith(
      's1',
      createPrPrompt({ ...target, base: 'develop' }, { draft: false })
    )
  })

  test('the quota caption is visible text, in both languages', async () => {
    setup()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Create PR' })).toBeEnabled())
    expect(
      screen.getByText('Create PR and Commit changes send a message to the agent and use quota')
    ).toBeVisible()
    expect(screen.getByRole('button', { name: 'Create PR' })).toHaveAccessibleDescription(
      /use quota/
    )
  })

  test('the quota caption is translated', async () => {
    setup(ready(), 'zh')
    await waitFor(() => expect(screen.getByRole('button', { name: '创建 PR' })).toBeEnabled())
    expect(screen.getByText('创建 PR 和提交改动都会发一条消息给 agent，消耗额度')).toBeVisible()
  })

  test('gh missing or logged out disables creating and says why', async () => {
    const missing = setup(
      ready({ gh: { installed: false, authed: false, github: { owner: 'o', repo: 'r' } } })
    )
    const main = await screen.findByRole('button', { name: 'Create PR' })
    await screen.findByText(/Install the GitHub CLI/)
    expect(main).toBeDisabled()
    expect(main).toHaveAccessibleDescription(/Install the GitHub CLI/)
    await userEvent.click(screen.getByRole('button', { name: 'Install GitHub CLI' }))
    expect(missing.api.openExternal).toHaveBeenCalledWith('https://cli.github.com')
  })

  test('not signed in tells the user to run gh auth login', async () => {
    setup(ready({ gh: { installed: true, authed: false, github: { owner: 'o', repo: 'r' } } }))
    const main = await screen.findByRole('button', { name: 'Create PR' })
    await screen.findByText(/gh auth login/)
    expect(main).toBeDisabled()
    expect(main).toHaveAccessibleDescription(/gh auth login/)
  })

  test('bound PR shows View PR and the Changes card line', async () => {
    const s = setup(ready({ pr: pr('OPEN') }))
    const view = await screen.findByRole('button', { name: /View PR/ })
    expect(screen.queryByRole('button', { name: 'Create PR' })).toBeNull()
    await userEvent.click(view)
    expect(s.api.openExternal).toHaveBeenCalledWith('https://github.com/o/r/pull/12')
    const card = screen.getByRole('region', { name: 'Changes' })
    await userEvent.click(within(card).getByRole('button', { name: 'Changes' }))
    expect(within(card).getByText('PR #12 · Open')).toBeInTheDocument()
    await userEvent.click(within(card).getByRole('button', { name: 'Open PR #12 on GitHub' }))
    expect(s.api.openExternal).toHaveBeenLastCalledWith('https://github.com/o/r/pull/12')
  })

  test('commit changes: disabled when clean, sends the prompt when dirty', async () => {
    const clean = setup(ready({ dirty: false }))
    const btn = await screen.findByRole('button', { name: 'Commit changes' })
    await waitFor(() => expect(clean.api.gitPr).toHaveBeenCalled())
    expect(btn).toBeDisabled()
    expect(btn).toHaveAccessibleDescription('No uncommitted changes to commit')
  })

  test('commit changes sends the commit prompt', async () => {
    const s = setup(ready({ dirty: true }))
    const btn = await screen.findByRole('button', { name: 'Commit changes' })
    await waitFor(() => expect(btn).toBeEnabled())
    await userEvent.click(btn)
    expect(s.api.send).toHaveBeenCalledWith('s1', commitPrompt(target))
  })

  test('manual create: not pushed says to push first', async () => {
    const s = setup()
    s.api.openCompare.mockResolvedValue('not_pushed')
    await screen.findByRole('button', { name: 'Create PR' })
    await userEvent.click(screen.getByRole('button', { name: 'More ways to create a PR' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Manually create PR' }))
    expect(s.api.openCompare).toHaveBeenCalledWith('s1', 'C:\\work\\proj')
    expect(await screen.findByText('Push the branch first, then try again.')).toBeInTheDocument()
    expect(s.api.send).not.toHaveBeenCalled()
  })

  test('manual create works without gh and says when there is no remote', async () => {
    const s = setup(ready({ gh: { installed: false, authed: false, github: null } }))
    s.api.openCompare.mockResolvedValue('no_remote')
    await screen.findByText(/Install the GitHub CLI/)
    await userEvent.click(screen.getByRole('button', { name: 'More ways to create a PR' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Manually create PR' }))
    expect(await screen.findByText('This repository has no GitHub remote.')).toBeInTheDocument()
  })

  test('menu: Esc closes and returns focus, arrows move', async () => {
    setup()
    await screen.findByRole('button', { name: 'Create PR' })
    const more = screen.getByRole('button', { name: 'More ways to create a PR' })
    await userEvent.click(more)
    const items = screen.getAllByRole('menuitem')
    await waitFor(() => expect(items[0]).toHaveFocus())
    await userEvent.keyboard('{ArrowDown}')
    expect(items[1]).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).toBeNull()
    expect(more).toHaveFocus()
  })

  test('a pr broadcast for this session fetches again; another session does not', async () => {
    const s = setup()
    await waitFor(() => expect(s.api.gitPr).toHaveBeenCalledTimes(1))
    s.emit({ type: 'pr', sessionId: 'other', pr: pr() })
    expect(s.api.gitPr).toHaveBeenCalledTimes(1)
    s.api.gitPr.mockResolvedValue(ready({ pr: pr() }))
    s.emit({ type: 'pr', sessionId: 's1', pr: pr() })
    expect(s.api.gitPr).toHaveBeenCalledTimes(2)
    expect(await screen.findByRole('button', { name: /View PR/ })).toBeInTheDocument()
  })

  test('PR state refreshes on open and at turn end', async () => {
    const s = setup(ready({ pr: pr('OPEN') }))
    await userEvent.click(screen.getByRole('button', { name: 'Changes' }))
    expect(await screen.findByText('PR #12 · Open')).toBeInTheDocument()
    expect(s.api.gitPr).toHaveBeenCalledTimes(1)
    expect(s.api.gitPr).toHaveBeenCalledWith('s1', 'C:\\work\\proj')

    s.api.gitPr.mockResolvedValue(ready({ pr: pr('MERGED') }))
    s.rerender({ ...s.view, running: true })
    expect(s.api.gitPr).toHaveBeenCalledTimes(1)
    s.rerender({ ...s.view, running: false })
    expect(s.api.gitPr).toHaveBeenCalledTimes(2)
    expect(await screen.findByText('PR #12 · Merged')).toBeInTheDocument()
    expect(screen.queryByText('PR #12 · Open')).toBeNull()
  })

  test('Chinese labels', async () => {
    setup(ready(), 'zh')
    expect(await screen.findByRole('button', { name: '创建 PR' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '提交改动' })).toBeInTheDocument()
  })

  test('two rapid clicks send once; Commit too; enabled again once the send settles', async () => {
    const s = setup()
    let done: () => void = () => {}
    s.api.send.mockImplementation(() => new Promise<'sent'>((r) => (done = () => r('sent'))))
    const main = await screen.findByRole('button', { name: 'Create PR' })
    await waitFor(() => expect(main).toBeEnabled())
    await userEvent.dblClick(main)
    expect(s.api.send).toHaveBeenCalledTimes(1)
    expect(main).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Commit changes' })).toBeDisabled()
    await act(async () => done())
    await waitFor(() => expect(main).toBeEnabled())
    const commit = screen.getByRole('button', { name: 'Commit changes' })
    await userEvent.dblClick(commit)
    expect(s.api.send).toHaveBeenCalledTimes(2)
  })

  test('actions are disabled while the agent is running', async () => {
    const s = setup()
    const main = await screen.findByRole('button', { name: 'Create PR' })
    await waitFor(() => expect(main).toBeEnabled())
    s.rerender({ ...s.view, running: true })
    expect(main).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Commit changes' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'More ways to create a PR' }))
    expect(screen.getByRole('menuitem', { name: /Create draft PR/ })).toBeDisabled()
    expect(screen.getByRole('menuitem', { name: 'Manually create PR' })).toBeEnabled()
    expect(s.api.send).not.toHaveBeenCalled()
  })

  test('keyboard: with gh missing the menu still reaches Manually create PR', async () => {
    const s = setup(ready({ gh: { installed: false, authed: false, github: null } }))
    await screen.findByText(/Install the GitHub CLI/)
    s.api.openCompare.mockResolvedValue('opened')
    screen.getByRole('button', { name: 'More ways to create a PR' }).focus()
    await userEvent.keyboard('{Enter}')
    const manual = screen.getByRole('menuitem', { name: 'Manually create PR' })
    await waitFor(() => expect(manual).toHaveFocus())
    await userEvent.keyboard('{ArrowDown}')
    expect(manual).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    expect(s.api.openCompare).toHaveBeenCalledWith('s1', 'C:\\work\\proj')
  })

  test('a failed first load says so, keeps manual usable and retries', async () => {
    const s = setup(new Error('boom'))
    expect(await screen.findByText(/Couldn.t read the PR status/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Create PR' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'More ways to create a PR' }))
    expect(screen.getByRole('menuitem', { name: 'Manually create PR' })).toBeEnabled()
    await userEvent.keyboard('{Escape}')

    s.api.gitPr.mockResolvedValue(ready())
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(s.api.gitPr).toHaveBeenCalledTimes(2)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Create PR' })).toBeEnabled())
    expect(screen.queryByText(/Couldn.t read the PR status/)).toBeNull()
  })

  test('the push-first note goes away on the next successful refresh', async () => {
    const s = setup()
    s.api.openCompare.mockResolvedValue('not_pushed')
    await screen.findByRole('button', { name: 'Create PR' })
    await userEvent.click(screen.getByRole('button', { name: 'More ways to create a PR' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Manually create PR' }))
    expect(await screen.findByText('Push the branch first, then try again.')).toBeInTheDocument()
    s.api.gitPr.mockImplementation(async () => ready()) // a fresh object, as over IPC
    s.emit({ type: 'pr', sessionId: 's1', pr: pr() })
    await waitFor(() =>
      expect(screen.queryByText('Push the branch first, then try again.')).toBeNull()
    )
  })

  test('a draft PR is labelled Draft', async () => {
    setup(ready({ pr: pr('DRAFT') }))
    await userEvent.click(screen.getByRole('button', { name: 'Changes' }))
    expect(await screen.findByText('PR #12 · Draft')).toBeInTheDocument()
  })
})
