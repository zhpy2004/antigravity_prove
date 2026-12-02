import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '../../src/renderer/src/App'
import { DiffPane } from '../../src/renderer/src/components/diff/DiffPane'
import { useGitDiff } from '../../src/renderer/src/git-store'
import { clampPaneWidth } from '../../src/renderer/src/components/diff/pane-width'
import { I18nContext, makeI18n } from '../../src/renderer/src/i18n'
import { DEFAULT_SETTINGS } from '../../src/shared/app-settings'
import type { ChangesSummary, DiffResult, FileStat } from '../../src/shared/git-types'
import type { SessionSummary } from '../../src/shared/types'
import { fakeApi, turn1View } from './helpers'

const REPO = {
  kind: 'repo' as const,
  root: 'C:\\work\\proj',
  commonDir: 'x',
  branch: 'feat',
  head: 'abc'
}
const stat = (path: string, o: Partial<FileStat> = {}): FileStat => ({
  path,
  status: 'M',
  additions: 1,
  deletions: 1,
  binary: false,
  untracked: false,
  ...o
})
const base = { branch: 'main', ref: 'main', mergeBase: 'm1', ahead: 3, behind: 2 }
const fileDiff = (path: string, body = ' ctx\n-old\n+new\n'): string =>
  `diff --git a/${path} b/${path}\nindex 1..2 100644\n--- a/${path}\n+++ b/${path}\n@@ -1,2 +1,2 @@\n${body}`
const bigPatch = (path: string, n: number): string =>
  `diff --git a/${path} b/${path}\nnew file mode 100644\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1,${n} @@\n` +
  Array.from({ length: n }, (_, i) => `+line ${i}\n`).join('')

const result = (files: FileStat[], patch: string, extra: Partial<DiffResult> = {}): DiffResult => ({
  repo: REPO,
  base: { ...base, unknown: false, isDefault: true },
  files,
  additions: files.reduce((n, f) => n + f.additions, 0),
  deletions: files.reduce((n, f) => n + f.deletions, 0),
  dirty: true,
  patch,
  ...extra
})
const summaryOf = (r: DiffResult): ChangesSummary => {
  const { patch: _p, commits: _c, olderCommits: _o, ...s } = r
  void _p
  void _c
  void _o
  return s
}

function setup(r: DiffResult = result([stat('a.ts')], fileDiff('a.ts')), focusPath?: string) {
  const api = fakeApi()
  api.gitDiff.mockResolvedValue(r)
  api.gitBranches.mockResolvedValue({
    defaultBranch: 'main',
    local: ['main', 'feat2'],
    remote: ['origin/main']
  })
  const onClose = vi.fn()
  const onSettings = vi.fn()
  const view = turn1View()
  const ui = (summary: ChangesSummary | null, lang: 'en' | 'zh' = 'en') => (
    <I18nContext.Provider value={makeI18n(lang, () => {})}>
      <DiffPane
        api={api}
        view={view}
        summary={summary}
        focusPath={focusPath}
        onClose={onClose}
        settings={DEFAULT_SETTINGS.diff}
        onSettings={onSettings}
      />
    </I18nContext.Provider>
  )
  return { api, onClose, onSettings, view, ui, summary: summaryOf(r) }
}

const lastReq = (api: ReturnType<typeof fakeApi>) => api.gitDiff.mock.lastCall?.[2]

describe('DiffPane', () => {
  test('scope picker: all by default, then uncommitted, then a commit', async () => {
    const commits = [
      { sha: 'aaa111', subject: 'Fix bug', author: 'me', at: 1 },
      { sha: 'bbb222', subject: 'Add thing', author: 'me', at: 2 }
    ]
    const s = setup(result([stat('a.ts')], fileDiff('a.ts'), { commits, olderCommits: 3 }))
    render(s.ui(s.summary))
    await screen.findByText('a.ts')
    expect(s.api.gitDiff).toHaveBeenCalledWith('s1', 'C:\\work\\proj', { scope: 'all' })

    await userEvent.click(screen.getByRole('button', { name: /All changes/ }))
    await userEvent.click(screen.getByRole('option', { name: 'Uncommitted' }))
    await waitFor(() => expect(lastReq(s.api)).toEqual({ scope: 'uncommitted' }))

    await userEvent.click(screen.getByRole('button', { name: /Uncommitted/ }))
    await userEvent.click(screen.getByRole('option', { name: 'Commits' }))
    expect(screen.getByText('3 older commits not shown')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('option', { name: /Fix bug/ }))
    await waitFor(() => expect(lastReq(s.api)).toEqual({ scope: 'commit', commit: 'aaa111' }))
  })

  test('a poll that found nothing new does not refetch the diff', async () => {
    const s = setup()
    const { rerender } = render(s.ui(s.summary))
    await screen.findByText('a.ts')
    const calls = s.api.gitDiff.mock.calls.length
    rerender(s.ui(structuredClone(s.summary))) // a new object with the same content
    await act(async () => {})
    expect(s.api.gitDiff.mock.calls.length).toBe(calls)
    rerender(s.ui({ ...structuredClone(s.summary), stamp: 'edited' })) // content moved on
    await waitFor(() => expect(s.api.gitDiff.mock.calls.length).toBe(calls + 1))
  })

  test('a commit that leaves the files and line counts alone still refetches the diff', async () => {
    const s = setup()
    const { rerender } = render(s.ui(s.summary))
    await screen.findByText('a.ts')
    const calls = s.api.gitDiff.mock.calls.length
    // The agent committed everything: the diff against the base is the same, but HEAD moved,
    // the tree is clean and the branch is one more commit ahead.
    const committed: ChangesSummary = {
      ...structuredClone(s.summary),
      repo: { ...REPO, head: 'def' },
      dirty: false,
      base: { ...s.summary.base!, ahead: s.summary.base!.ahead + 1 }
    }
    rerender(s.ui(committed))
    await waitFor(() => expect(s.api.gitDiff.mock.calls.length).toBe(calls + 1))
  })

  test('a refetch with the same patch keeps the previous result and parsed files', async () => {
    const s = setup()
    const { result: hook, rerender } = renderHook(
      ({ key }: { key: string }) => useGitDiff(s.api, s.view, { scope: 'all' }, key),
      { initialProps: { key: 'a' } }
    )
    await waitFor(() => expect(hook.current.result).not.toBeNull())
    const first = hook.current
    s.api.gitDiff.mockImplementation(async () =>
      structuredClone(result([stat('a.ts')], fileDiff('a.ts')))
    )
    rerender({ key: 'b' })
    await waitFor(() => expect(s.api.gitDiff.mock.calls.length).toBe(2))
    await act(async () => {})
    expect(hook.current.result).toBe(first.result)
    expect(hook.current.files).toBe(first.files)
  })

  test('compare against: search, default is marked, picking refetches', async () => {
    const s = setup()
    render(s.ui(s.summary))
    await screen.findByText('a.ts')
    const before = s.api.gitDiff.mock.calls.length
    await userEvent.click(screen.getByRole('button', { name: /vs main/ }))
    const box = await screen.findByRole('searchbox', { name: 'Search branches' })
    const main = await screen.findByRole('option', { name: /^main/ })
    expect(within(main).getByText('default')).toBeInTheDocument()
    await userEvent.type(box, 'feat')
    expect(screen.queryByRole('option', { name: /^main/ })).toBeNull()
    await userEvent.click(screen.getByRole('option', { name: 'feat2' }))
    expect(s.api.gitSetCompare).toHaveBeenCalledWith('s1', 'feat2')
    await waitFor(() => expect(s.api.gitDiff.mock.calls.length).toBeGreaterThan(before))
  })

  test('picking the default branch clears the override', async () => {
    const s = setup()
    render(s.ui(s.summary))
    await userEvent.click(await screen.findByRole('button', { name: /vs main/ }))
    await userEvent.click(await screen.findByRole('option', { name: /^main/ }))
    expect(s.api.gitSetCompare).toHaveBeenCalledWith('s1', null)
  })

  test('header shows ahead and behind, localized', async () => {
    const s = setup()
    const { rerender } = render(s.ui(s.summary))
    expect(
      await screen.findByRole('button', { name: 'vs main · 3 ahead · 2 behind' })
    ).toBeVisible()
    rerender(s.ui(s.summary, 'zh'))
    expect(screen.getByRole('button', { name: 'vs main · 领先 3 · 落后 2' })).toBeVisible()
  })

  test('an unknown base says it is comparing with HEAD', async () => {
    const r = result([stat('a.ts')], fileDiff('a.ts'))
    r.base = {
      ...base,
      branch: 'HEAD',
      ref: 'HEAD',
      ahead: 0,
      behind: 0,
      unknown: true,
      isDefault: false
    }
    const s = setup(r)
    render(s.ui(s.summary, 'zh'))
    expect(await screen.findByText('没找到默认分支，正在和 HEAD 比较')).toBeInTheDocument()
  })

  test('hunks: removed lines only have an old number, added only a new one', async () => {
    const s = setup()
    const { container } = render(s.ui(s.summary))
    await screen.findByText('a.ts')
    const rows = [...container.querySelectorAll('.dp-line')]
    const cells = (i: number) => [...rows[i].querySelectorAll('.dp-no')].map((c) => c.textContent)
    expect(cells(0)).toEqual(['1', '1']) // ctx
    expect(cells(1)).toEqual(['2', '']) // del
    expect(cells(2)).toEqual(['', '2']) // add
    expect(rows[1]).toHaveClass('del')
    expect(rows[2]).toHaveClass('add')
    expect(screen.getByRole('separator', { name: '@@ -1,2 +1,2 @@' })).toBeInTheDocument()
  })

  test('a very large file starts collapsed and expands on click', async () => {
    const s = setup(
      result([stat('big.ts', { additions: 3001, deletions: 0 })], bigPatch('big.ts', 3001))
    )
    const { container } = render(s.ui(s.summary))
    await screen.findByText('This file has a lot of changes, click to expand')
    expect(container.querySelectorAll('.dp-line')).toHaveLength(0)
    await userEvent.click(screen.getByText('This file has a lot of changes, click to expand'))
    expect(container.querySelectorAll('.dp-line')).toHaveLength(3001)
  })

  test('more than 100 files: all collapsed; expand all / collapse all work', async () => {
    const files = Array.from({ length: 101 }, (_, i) => stat(`f${i}.ts`))
    const patch = files.map((f) => fileDiff(f.path)).join('')
    const s = setup(result(files, patch))
    const { container } = render(s.ui(s.summary))
    await screen.findByText('f100.ts')
    expect(container.querySelectorAll('.dp-line')).toHaveLength(0)
    await userEvent.click(screen.getByRole('button', { name: 'Expand all' }))
    expect(container.querySelectorAll('.dp-line')).toHaveLength(101 * 3)
    await userEvent.click(screen.getByRole('button', { name: 'Collapse all' }))
    expect(container.querySelectorAll('.dp-line')).toHaveLength(0)
  })

  test('a file header toggles its body', async () => {
    const s = setup()
    const { container } = render(s.ui(s.summary))
    const head = await screen.findByRole('button', { name: /a\.ts/ })
    expect(head).toHaveAttribute('aria-expanded', 'true')
    await userEvent.click(head)
    expect(head).toHaveAttribute('aria-expanded', 'false')
    expect(container.querySelectorAll('.dp-line')).toHaveLength(0)
  })

  test('focusPath scrolls to that file and opens it', async () => {
    const scroll = vi.fn()
    const original = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = scroll
    onTestFinished(() => {
      Element.prototype.scrollIntoView = original
    })
    const files = Array.from({ length: 101 }, (_, i) => stat(`f${i}.ts`))
    const s = setup(result(files, files.map((f) => fileDiff(f.path)).join('')), 'f7.ts')
    const { container } = render(s.ui(s.summary))
    await waitFor(() => expect(scroll).toHaveBeenCalled())
    const target = container.querySelector('[data-path="f7.ts"]')
    expect(scroll.mock.contexts).toContain(target)
    expect(container.querySelectorAll('.dp-line')).toHaveLength(3)
  })

  test('binary and skipped files say so instead of showing lines', async () => {
    const s = setup(
      result(
        [
          stat('img.png', { binary: true }),
          stat('huge.log', { status: 'A', untracked: true, skipped: true })
        ],
        ''
      )
    )
    render(s.ui(s.summary))
    expect(await screen.findByText('Binary file')).toBeInTheDocument()
    expect(screen.getByText('Not expanded')).toBeInTheDocument()
  })

  test('a failed read shows an error and a new summary refetches', async () => {
    const s = setup()
    s.api.gitDiff.mockRejectedValueOnce(new Error('boom'))
    const { rerender } = render(s.ui(s.summary))
    expect(await screen.findByText('Could not read the changes')).toBeInTheDocument()
    rerender(s.ui({ ...s.summary, stamp: 'e1' }))
    expect(await screen.findByText('a.ts')).toBeInTheDocument()
  })

  test('a stale response cannot overwrite a newer one', async () => {
    const s = setup()
    let first: (r: DiffResult) => void = () => {}
    s.api.gitDiff.mockImplementationOnce(() => new Promise<DiffResult>((r) => (first = r)))
    const { rerender } = render(s.ui(s.summary))
    rerender(s.ui({ ...s.summary, stamp: 'e2' }))
    await screen.findByText('a.ts')
    await act(async () => first(result([stat('old.ts')], fileDiff('old.ts'))))
    expect(screen.queryByText('old.ts')).toBeNull()
    expect(screen.getByText('a.ts')).toBeInTheDocument()
  })

  test('the pane is a labelled region and closes', async () => {
    const s = setup()
    render(s.ui(s.summary))
    expect(screen.getByRole('region', { name: 'Diff' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Close diff' }))
    expect(s.onClose).toHaveBeenCalled()
  })

  test('dragging the edge writes the width once, clamped to 420', () => {
    const s = setup()
    render(s.ui(s.summary))
    const sep = screen.getByRole('separator', { name: 'Resize diff pane' })
    fireEvent.pointerDown(sep, { clientX: 1000, pointerId: 1 })
    fireEvent.pointerMove(sep, { clientX: 900, pointerId: 1 })
    fireEvent.pointerMove(sep, { clientX: 880, pointerId: 1 })
    expect(s.onSettings).not.toHaveBeenCalled()
    fireEvent.pointerUp(sep, { clientX: 880, pointerId: 1 })
    expect(s.onSettings).toHaveBeenCalledTimes(1)
    // jsdom has no layout, so the available room is 0 and the 420 floor wins.
    expect(s.onSettings).toHaveBeenCalledWith({ ...DEFAULT_SETTINGS.diff, paneWidth: 420 })
  })

  test('the shown width leaves the chat 480 px and follows window resizes', () => {
    const s = setup()
    const { container } = render(s.ui(s.summary))
    const parent = container as HTMLElement
    const pane = () => screen.getByRole('region', { name: 'Diff' })
    Object.defineProperty(parent, 'clientWidth', { configurable: true, value: 1200 })
    act(() => window.dispatchEvent(new Event('resize')))
    expect(pane().style.width).toBe('560px') // 1200 - 480 = 720 of room
    Object.defineProperty(parent, 'clientWidth', { configurable: true, value: 1000 })
    act(() => window.dispatchEvent(new Event('resize')))
    expect(pane().style.width).toBe('520px')
    Object.defineProperty(parent, 'clientWidth', { configurable: true, value: 800 })
    act(() => window.dispatchEvent(new Event('resize')))
    expect(pane().style.width).toBe('420px')
  })

  test('the resizing class is removed when the pane unmounts mid-drag', () => {
    const s = setup()
    const { unmount } = render(s.ui(s.summary))
    fireEvent.pointerDown(screen.getByRole('separator', { name: 'Resize diff pane' }), {
      clientX: 500,
      pointerId: 1
    })
    expect(document.body).toHaveClass('resizing')
    unmount()
    expect(document.body).not.toHaveClass('resizing')
  })

  test('losing pointer capture ends the drag and saves the last width', () => {
    const s = setup()
    render(s.ui(s.summary))
    const sep = screen.getByRole('separator', { name: 'Resize diff pane' })
    fireEvent.pointerDown(sep, { clientX: 500, pointerId: 1 })
    fireEvent.pointerMove(sep, { clientX: 400, pointerId: 1 })
    fireEvent.lostPointerCapture(sep, { pointerId: 1 })
    expect(document.body).not.toHaveClass('resizing')
    expect(s.onSettings).toHaveBeenCalledTimes(1)
  })

  test('a failed refresh keeps the last result and says so', async () => {
    const s = setup()
    const { rerender } = render(s.ui(s.summary))
    await screen.findByText('a.ts')
    s.api.gitDiff.mockRejectedValueOnce(new Error('boom'))
    rerender(s.ui({ ...s.summary, stamp: 'e3' }))
    expect(await screen.findByText('Refresh failed; showing the last result')).toBeInTheDocument()
    expect(screen.getByText('a.ts')).toBeInTheDocument()
    rerender(s.ui({ ...s.summary, stamp: 'e4' }))
    await waitFor(() =>
      expect(screen.queryByText('Refresh failed; showing the last result')).toBeNull()
    )
  })

  test('clampPaneWidth keeps 420 for the pane and 480 for the chat', () => {
    expect(clampPaneWidth(300, 900)).toBe(420)
    expect(clampPaneWidth(700, 900)).toBe(700)
    expect(clampPaneWidth(950, 900)).toBe(900)
    expect(clampPaneWidth(950, 100)).toBe(420)
  })
})

describe('Diff pane in the app', () => {
  const LIST: SessionSummary[] = [
    { sessionId: 'm', title: 'Mine', cwd: 'E:\\proj', source: 'app', inProject: true }
  ]
  async function openApp() {
    const api = fakeApi()
    const r = result([stat('a.ts')], fileDiff('a.ts'))
    api.listSessions.mockResolvedValue(LIST)
    api.loadSession.mockResolvedValue({ sessionId: 'm', configOptions: [] })
    api.gitChanges.mockResolvedValue(summaryOf(r))
    api.gitDiff.mockResolvedValue(r)
    render(<App api={api} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Mine' }))
    await screen.findByRole('region', { name: 'Changes' })
    return api
  }

  test('Ctrl+Shift+D toggles the pane', async () => {
    await openApp()
    expect(screen.queryByRole('region', { name: 'Diff' })).toBeNull()
    await userEvent.keyboard('{Control>}{Shift>}d{/Shift}{/Control}')
    expect(await screen.findByRole('region', { name: 'Diff' })).toBeInTheDocument()
    await userEvent.keyboard('{Control>}{Shift>}d{/Shift}{/Control}')
    expect(screen.queryByRole('region', { name: 'Diff' })).toBeNull()
  })

  test('the Changes card totals open the pane', async () => {
    const api = await openApp()
    await userEvent.click(screen.getByRole('button', { name: /Open diff, \+1 -1/ }))
    expect(await screen.findByRole('region', { name: 'Diff' })).toBeInTheDocument()
    await waitFor(() => expect(api.gitDiff).toHaveBeenCalledWith('m', 'E:\\proj', { scope: 'all' }))
  })
})
