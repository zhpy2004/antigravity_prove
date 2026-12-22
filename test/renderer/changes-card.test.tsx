import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { ChangesCard } from '../../src/renderer/src/components/ChangesCard'
import { useGitChanges } from '../../src/renderer/src/git-store'
import type { ChangesSummary, FileStat } from '../../src/shared/git-types'
import type { SessionView, ToolItem } from '../../src/shared/types'
import { fakeApi, turn1View } from './helpers'

const file = (path: string, status: FileStat['status'] = 'M'): FileStat => ({
  path,
  status,
  additions: 1,
  deletions: 0,
  binary: false,
  untracked: false
})

const summary = (files: FileStat[], additions = 128, deletions = 40): ChangesSummary => ({
  repo: { kind: 'repo', root: 'C:\\work\\proj', commonDir: 'x', branch: 'main', head: 'abc' },
  files,
  additions,
  deletions,
  dirty: files.length > 0
})

const tool = (id: string, kind: ToolItem['kind'], status: ToolItem['status']): ToolItem => ({
  type: 'tool',
  id,
  name: 't',
  kind,
  status,
  title: 't',
  paths: [],
  diffs: []
})

const baseView = (): SessionView => ({ ...turn1View(), items: [], running: false })

describe('ChangesCard', () => {
  test('shows totals and files', () => {
    const files = [file('src/a.ts'), file('src/b.ts', 'A'), file('src/c.ts', 'D')]
    render(<ChangesCard view={baseView()} summary={summary(files)} onOpenDiff={() => {}} />)
    const card = screen.getByRole('region', { name: 'Changes' })
    expect(within(card).getByText('+128')).toBeInTheDocument()
    expect(within(card).getByText('-40')).toBeInTheDocument()
    fireEvent.click(within(card).getByRole('button', { name: 'Changes' }))
    const rows = within(card).getAllByRole('listitem')
    expect(rows).toHaveLength(3)
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringMatching(/^Msrc\/a\.ts/),
      expect.stringMatching(/^Asrc\/b\.ts/),
      expect.stringMatching(/^Dsrc\/c\.ts/)
    ])
  })

  test('lists at most 20 files and says how many more', () => {
    const files = Array.from({ length: 25 }, (_, i) => file(`f${i}.ts`))
    render(<ChangesCard view={baseView()} summary={summary(files)} onOpenDiff={() => {}} />)
    const card = screen.getByRole('region', { name: 'Changes' })
    fireEvent.click(within(card).getByRole('button', { name: 'Changes' }))
    expect(within(card).getAllByRole('listitem')).toHaveLength(20)
    expect(within(card).getByText('5 more')).toBeInTheDocument()
  })

  test('not a repo and no changes', () => {
    const { rerender } = render(
      <ChangesCard
        view={baseView()}
        summary={{ ...summary([]), repo: { kind: 'not_repo' } }}
        onOpenDiff={() => {}}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Changes' }))
    expect(screen.getByText('Not a git repository')).toBeInTheDocument()
    rerender(<ChangesCard view={baseView()} summary={summary([], 0, 0)} onOpenDiff={() => {}} />)
    expect(screen.getByText('No changes')).toBeInTheDocument()
  })

  test('clicking totals opens the diff; clicking a file opens it focused', () => {
    const onOpenDiff = vi.fn()
    render(
      <ChangesCard
        view={baseView()}
        summary={summary([file('src/a.ts')])}
        onOpenDiff={onOpenDiff}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /\+128/ }))
    expect(onOpenDiff).toHaveBeenLastCalledWith()
    fireEvent.click(screen.getByRole('button', { name: 'Changes' }))
    fireEvent.click(screen.getByRole('button', { name: /src\/a\.ts/ }))
    expect(onOpenDiff).toHaveBeenLastCalledWith('src/a.ts')
  })
})

describe('useGitChanges', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const setup = async (view: SessionView, paneOpen = false) => {
    const api = fakeApi()
    api.gitChanges.mockResolvedValue(summary([file('a.ts')]))
    const hook = renderHook(
      ({ v, open }: { v: SessionView; open: boolean }) => useGitChanges(api, v, { paneOpen: open }),
      { initialProps: { v: view, open: paneOpen } }
    )
    await act(async () => {})
    return { api, hook }
  }

  test('loads once on mount and exposes the summary', async () => {
    const { api, hook } = await setup(baseView())
    expect(api.gitChanges).toHaveBeenCalledTimes(1)
    expect(api.gitChanges).toHaveBeenCalledWith('s1', 'C:\\work\\proj')
    expect(hook.result.current.summary?.files).toHaveLength(1)
  })

  test('does nothing without a folder', async () => {
    const { api, hook } = await setup({ ...baseView(), cwd: undefined })
    expect(api.gitChanges).not.toHaveBeenCalled()
    expect(hook.result.current.summary).toBeNull()
  })

  test('refreshes after an edit tool completes; two completions within 1s cost one call', async () => {
    const v0 = {
      ...baseView(),
      items: [tool('e1', 'edit', 'in_progress'), tool('x1', 'execute', 'in_progress')]
    }
    const { api, hook } = await setup(v0)
    hook.rerender({
      v: { ...v0, items: [tool('e1', 'edit', 'completed'), tool('x1', 'execute', 'in_progress')] },
      open: false
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400)
    })
    hook.rerender({
      v: { ...v0, items: [tool('e1', 'edit', 'completed'), tool('x1', 'execute', 'completed')] },
      open: false
    })
    expect(api.gitChanges).toHaveBeenCalledTimes(1)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(700)
    })
    expect(api.gitChanges).toHaveBeenCalledTimes(2)
    // Re-rendering with the same completed tools does not trigger again.
    hook.rerender({
      v: { ...v0, items: [tool('e1', 'edit', 'completed'), tool('x1', 'execute', 'completed')] },
      open: false
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })
    expect(api.gitChanges).toHaveBeenCalledTimes(2)
  })

  test('already-completed tools on first view do not trigger a refresh', async () => {
    const v0 = { ...baseView(), items: [tool('e1', 'edit', 'completed')] }
    const { api } = await setup(v0)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })
    expect(api.gitChanges).toHaveBeenCalledTimes(1)
  })

  test('refreshes at turn end and on window focus', async () => {
    const { api, hook } = await setup({ ...baseView(), running: true })
    hook.rerender({ v: { ...baseView(), running: false }, open: false })
    await act(async () => {})
    expect(api.gitChanges).toHaveBeenCalledTimes(2)
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })
    expect(api.gitChanges).toHaveBeenCalledTimes(3)
  })

  test('polls every 10s only while the pane is open', async () => {
    const closed = await setup(baseView(), false)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000)
    })
    expect(closed.api.gitChanges).toHaveBeenCalledTimes(1)
    closed.hook.unmount()

    const open = await setup(baseView(), true)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000)
    })
    expect(open.api.gitChanges).toHaveBeenCalledTimes(2)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000)
    })
    expect(open.api.gitChanges).toHaveBeenCalledTimes(3)
  })

  test('switching sessions drops the old summary and ignores a stale response', async () => {
    const api = fakeApi()
    let resolveOld: (s: ChangesSummary) => void = () => {}
    api.gitChanges.mockImplementationOnce(() => new Promise((r) => (resolveOld = r)))
    api.gitChanges.mockResolvedValue(summary([file('new.ts'), file('new2.ts')]))
    const hook = renderHook(
      ({ v }: { v: SessionView }) => useGitChanges(api, v, { paneOpen: false }),
      { initialProps: { v: baseView() } }
    )
    hook.rerender({ v: { ...baseView(), sessionId: 's2' } })
    await act(async () => {})
    expect(hook.result.current.summary?.files).toHaveLength(2)
    await act(async () => {
      resolveOld(summary([file('old.ts')]))
    })
    expect(hook.result.current.summary?.files).toHaveLength(2)
    hook.rerender({ v: { ...baseView(), sessionId: 's3' } })
    expect(hook.result.current.summary).toBeNull()
  })

  test('going A to B to A shows A last summary at once', async () => {
    const api = fakeApi()
    api.gitChanges.mockResolvedValue(summary([file('a.ts')]))
    const hook = renderHook(
      ({ v }: { v: SessionView }) => useGitChanges(api, v, { paneOpen: false }),
      { initialProps: { v: baseView() } }
    )
    await act(async () => {})
    api.gitChanges.mockResolvedValue(summary([file('b1.ts'), file('b2.ts')]))
    hook.rerender({ v: { ...baseView(), sessionId: 's2' } })
    await act(async () => {})
    expect(hook.result.current.summary?.files).toHaveLength(2)
    api.gitChanges.mockImplementation(() => new Promise(() => {}))
    hook.rerender({ v: baseView() })
    expect(hook.result.current.summary?.files.map((f) => f.path)).toEqual(['a.ts'])
  })

  test('an older response that lands last does not overwrite a newer one', async () => {
    const api = fakeApi()
    const pending: ((s: ChangesSummary) => void)[] = []
    api.gitChanges.mockImplementation(() => new Promise((r) => pending.push(r)))
    const hook = renderHook(() => useGitChanges(api, baseView(), { paneOpen: false }))
    await act(async () => {
      hook.result.current.refresh()
    })
    expect(pending).toHaveLength(2)
    await act(async () => {
      pending[1](summary([file('new.ts')]))
    })
    await act(async () => {
      pending[0](summary([file('old.ts')]))
    })
    expect(hook.result.current.summary?.files.map((f) => f.path)).toEqual(['new.ts'])
  })

  test('a refresh that finds the same summary keeps the same object', async () => {
    const api = fakeApi()
    api.gitChanges.mockImplementation(async () => summary([file('a.ts')]))
    const hook = renderHook(() => useGitChanges(api, baseView(), { paneOpen: false }))
    await act(async () => {})
    const first = hook.result.current.summary
    expect(first).not.toBeNull()
    await act(async () => {
      hook.result.current.refresh()
    })
    expect(api.gitChanges).toHaveBeenCalledTimes(2)
    expect(hook.result.current.summary).toBe(first)
  })

  test('a failing call keeps the last summary', async () => {
    const { api, hook } = await setup(baseView())
    api.gitChanges.mockRejectedValue(new Error('boom'))
    await act(async () => {
      hook.result.current.refresh()
    })
    expect(hook.result.current.summary?.files).toHaveLength(1)
  })
})
