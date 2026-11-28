import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Composer } from '../../src/renderer/src/components/Composer'
import { DiffPane } from '../../src/renderer/src/components/diff/DiffPane'
import { I18nContext, makeI18n } from '../../src/renderer/src/i18n'
import { DEFAULT_SETTINGS } from '../../src/shared/app-settings'
import type { DiffResult, FileStat } from '../../src/shared/git-types'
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
const patch = (path: string, body: string, head = '@@ -1,3 +1,3 @@'): string =>
  `diff --git a/${path} b/${path}\nindex 1..2 100644\n--- a/${path}\n+++ b/${path}\n${head}\n${body}`
const result = (files: FileStat[], p: string): DiffResult => ({
  repo: REPO,
  base: {
    branch: 'main',
    ref: 'main',
    mergeBase: 'm1',
    ahead: 0,
    behind: 0,
    unknown: false,
    isDefault: true
  },
  files,
  additions: 1,
  deletions: 1,
  dirty: true,
  patch: p
})

function setup(r: DiffResult, diff = { ...DEFAULT_SETTINGS.diff, wordHighlight: false }) {
  const api = fakeApi()
  api.gitDiff.mockResolvedValue(r)
  api.gitBranches.mockResolvedValue({ defaultBranch: 'main', local: ['main'], remote: [] })
  const onSettings = vi.fn()
  const view = turn1View()
  render(
    <I18nContext.Provider value={makeI18n('en', () => {})}>
      <DiffPane
        api={api}
        view={view}
        summary={null}
        onClose={vi.fn()}
        settings={diff}
        onSettings={onSettings}
      />
      <Composer view={view} sessionId="s1" api={api} queue={[]} />
    </I18nContext.Provider>
  )
  return { api, onSettings }
}

const A = result(
  [stat('src/a.ts')],
  patch('src/a.ts', ' keep\n-const b = 2\n+const b = 3\n tail\n')
)

describe('diff view options', () => {
  const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  afterEach(() => {
    if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard)
    else Reflect.deleteProperty(navigator, 'clipboard')
    vi.restoreAllMocks()
  })

  test('near the bottom the menu opens upward with top reset', async () => {
    const user = userEvent.setup()
    setup(A)
    await screen.findByText('tail')
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(600)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      top: 560,
      bottom: 580,
      left: 400,
      right: 420,
      width: 20,
      height: 20,
      x: 400,
      y: 560,
      toJSON: () => ({})
    })
    await user.click(screen.getByRole('button', { name: 'File actions' }))
    const menu = screen.getByRole('menu')
    expect(menu.style.top).toBe('auto')
    expect(menu.style.bottom).toBe('44px')
  })

  test('with room below the menu opens downward with bottom reset', async () => {
    const user = userEvent.setup()
    setup(A)
    await screen.findByText('tail')
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(900)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      top: 100,
      bottom: 120,
      left: 400,
      right: 420,
      width: 20,
      height: 20,
      x: 400,
      y: 100,
      toJSON: () => ({})
    })
    await user.click(screen.getByRole('button', { name: 'File actions' }))
    const menu = screen.getByRole('menu')
    expect(menu.style.top).toBe('124px')
    expect(menu.style.bottom).toBe('auto')
  })

  test('Tab closes the file menu and returns focus to its button', async () => {
    const user = userEvent.setup()
    setup(A)
    await screen.findByText('tail')
    const btn = screen.getByRole('button', { name: 'File actions' })
    await user.click(btn)
    expect(screen.getByRole('menu')).toBeInTheDocument()
    await user.keyboard('{Tab}')
    expect(screen.queryByRole('menu')).toBeNull()
    expect(btn).toHaveFocus()
  })

  test('split layout pairs deletions with additions', async () => {
    const r = result(
      [stat('a.ts', { additions: 2 })],
      patch('a.ts', ' keep\n-old one\n+new one\n+new two\n', '@@ -1,2 +1,3 @@')
    )
    setup(r, { ...DEFAULT_SETTINGS.diff, layout: 'split' })
    await screen.findAllByText('keep')
    const left = [...document.querySelectorAll('.dp-cell.left')]
    const right = [...document.querySelectorAll('.dp-cell.right')]
    expect(left).toHaveLength(3)
    expect(right).toHaveLength(3)
    expect(left.map((c) => c.className.split(' ').slice(2).join())).toEqual(['ctx', 'del', 'empty'])
    expect(right.map((c) => c.className.split(' ').slice(2).join())).toEqual(['ctx', 'add', 'add'])
    expect(left[0].textContent).toContain('keep')
    expect(right[0].textContent).toContain('keep')
    expect(left[1].textContent).toContain('old one')
    expect(right[2].textContent).toContain('new two')
  })

  test('hide whitespace refetches with -w and is saved in settings', async () => {
    const user = userEvent.setup()
    const { onSettings } = setup(A)
    await screen.findByText('tail')
    await user.click(screen.getByRole('button', { name: 'View options' }))
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Hide whitespace' }))
    expect(onSettings).toHaveBeenCalledWith({
      ...DEFAULT_SETTINGS.diff,
      wordHighlight: false,
      hideWhitespace: true
    })
  })

  test('hideWhitespace setting asks the main process for ignoreWhitespace', async () => {
    const { api } = setup(A, {
      ...DEFAULT_SETTINGS.diff,
      wordHighlight: false,
      hideWhitespace: true
    })
    await screen.findByText('tail')
    expect(api.gitDiff.mock.lastCall?.[2]).toMatchObject({ ignoreWhitespace: true })
  })

  test('word highlight marks only the changed words', async () => {
    setup(A, { ...DEFAULT_SETTINGS.diff, wordHighlight: true })
    await waitFor(() => expect(document.querySelectorAll('mark').length).toBe(2))
    expect([...document.querySelectorAll('mark')].map((m) => m.textContent)).toEqual(['2', '3'])
  })

  test('no marks when word highlight is off', async () => {
    setup(A, { ...DEFAULT_SETTINGS.diff, wordHighlight: false })
    await screen.findByText('tail')
    expect(document.querySelectorAll('mark')).toHaveLength(0)
  })

  test('word highlight also works in split layout', async () => {
    setup(A, { ...DEFAULT_SETTINGS.diff, layout: 'split', wordHighlight: true })
    await waitFor(() => expect(document.querySelectorAll('mark').length).toBe(2))
  })

  test('file menu: copy, reveal, open and attach', async () => {
    const user = userEvent.setup()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const { api } = setup(A)
    await screen.findByText('tail')
    const more = (): HTMLElement => screen.getByRole('button', { name: 'File actions' })

    await user.click(more())
    await user.click(screen.getByRole('menuitem', { name: 'Copy path' }))
    expect(writeText).toHaveBeenCalledWith('src/a.ts')

    await user.click(more())
    await user.click(screen.getByRole('menuitem', { name: 'Show in file manager' }))
    expect(api.revealPath).toHaveBeenCalledWith('C:\\work\\proj\\src\\a.ts')

    await user.click(more())
    await user.click(screen.getByRole('menuitem', { name: 'Open with default app' }))
    expect(api.openPath).toHaveBeenCalledWith('C:\\work\\proj\\src\\a.ts')

    await user.click(more())
    await user.click(screen.getByRole('menuitem', { name: 'Attach to chat' }))
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('@src/a.ts ')
    const tray = screen.getByRole('list', { name: 'Attachments' })
    expect(within(tray).getByText('a.ts')).toBeInTheDocument()
  })

  test('the open menu is drawn outside the scrolling file list', async () => {
    const user = userEvent.setup()
    setup(A)
    await screen.findByText('tail')
    await user.click(screen.getByRole('button', { name: 'File actions' }))
    const menu = screen.getByRole('menu')
    expect(menu.closest('.diff-files')).toBeNull()
    expect(menu.closest('.diff-file-bar')).toBeNull()
    expect(document.body.contains(menu)).toBe(true)
  })

  test('a failed action says so', async () => {
    const user = userEvent.setup()
    const { api } = setup(A)
    api.revealPath.mockRejectedValue(new Error('outside'))
    await screen.findByText('tail')
    await user.click(screen.getByRole('button', { name: 'File actions' }))
    await user.click(screen.getByRole('menuitem', { name: 'Show in file manager' }))
    expect(await screen.findByText("Couldn't open the file")).toBeInTheDocument()
  })

  test('a failed copy says so', async () => {
    const user = userEvent.setup()
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
      configurable: true
    })
    setup(A)
    await screen.findByText('tail')
    await user.click(screen.getByRole('button', { name: 'File actions' }))
    await user.click(screen.getByRole('menuitem', { name: 'Copy path' }))
    expect(await screen.findByText("Couldn't copy the path")).toBeInTheDocument()
  })

  test('a deleted file keeps copy but cannot be shown, opened or attached', async () => {
    const user = userEvent.setup()
    setup(result([stat('gone.ts', { status: 'D' })], patch('gone.ts', ' x\n-y\n')))
    await screen.findByText('x')
    await user.click(screen.getByRole('button', { name: 'File actions' }))
    expect(screen.getByRole('menuitem', { name: 'Copy path' })).toBeEnabled()
    for (const n of ['Show in file manager', 'Open with default app', 'Attach to chat'])
      expect(screen.getByRole('menuitem', { name: n })).toBeDisabled()
  })

  test('the file menu closes on Escape', async () => {
    const user = userEvent.setup()
    setup(A)
    await screen.findByText('tail')
    await user.click(screen.getByRole('button', { name: 'File actions' }))
    expect(screen.getByRole('menu')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).toBeNull()
  })

  test('renamed file header shows old → new', async () => {
    const r = result([stat('new.ts', { status: 'R', oldPath: 'old.ts' })], patch('new.ts', ' x\n'))
    setup(r)
    expect(await screen.findByText('old.ts → new.ts')).toBeInTheDocument()
  })
})
