import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Composer } from '../../src/renderer/src/components/Composer'
import { DiffPane } from '../../src/renderer/src/components/diff/DiffPane'
import { getComments, removeComments } from '../../src/renderer/src/comments-store'
import { I18nContext, makeI18n } from '../../src/renderer/src/i18n'
import { DEFAULT_SETTINGS } from '../../src/shared/app-settings'
import type { ChangesSummary, DiffResult, FileStat } from '../../src/shared/git-types'
import { withComments } from '../../src/shared/review-comments'
import { fakeApi, turn1View } from './helpers'

const REPO = {
  kind: 'repo' as const,
  root: 'C:\\work\\proj',
  commonDir: 'x',
  branch: 'feat',
  head: 'abc'
}
const stat = (path: string): FileStat => ({
  path,
  status: 'M',
  additions: 1,
  deletions: 1,
  binary: false,
  untracked: false
})
const patch = (path: string, body: string, head: string): string =>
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

// new lines: 12 l12, 13 l13, 14 l14 / 15 l15; old line 14 is "old14"
const A = result(
  [stat('src/a.ts')],
  patch('src/a.ts', ' l12\n l13\n-old14\n+l14\n l15\n', '@@ -12,4 +12,4 @@')
)
const B = result(
  [stat('src/a.ts')],
  patch('src/a.ts', ' unrelated\n other\n shifted\n', '@@ -1,3 +1,3 @@')
)

const settings = { ...DEFAULT_SETTINGS.diff, wordHighlight: false }
const sum = (n: number): ChangesSummary => ({ n, stamp: String(n) }) as unknown as ChangesSummary

function tree(
  api: ReturnType<typeof fakeApi>,
  sessionId: string,
  layout: 'unified' | 'split',
  summary: ChangesSummary | null
): React.JSX.Element {
  const view = { ...turn1View(), sessionId }
  return (
    <I18nContext.Provider value={makeI18n('en', () => {})}>
      <DiffPane
        api={api}
        view={view}
        summary={summary}
        onClose={vi.fn()}
        settings={{ ...settings, layout }}
        onSettings={vi.fn()}
      />
      <Composer view={view} sessionId={sessionId} api={api} queue={[]} />
    </I18nContext.Provider>
  )
}

function setup(r: DiffResult = A, layout: 'unified' | 'split' = 'unified') {
  const api = fakeApi()
  api.gitDiff.mockResolvedValue(r)
  api.gitBranches.mockResolvedValue({ defaultBranch: 'main', local: ['main'], remote: [] })
  const utils = render(tree(api, 's1', layout, null))
  return {
    api,
    refresh: (next: DiffResult, n: number) => {
      api.gitDiff.mockResolvedValue(next)
      utils.rerender(tree(api, 's1', layout, sum(n)))
    },
    show: (sessionId: string) => utils.rerender(tree(api, sessionId, layout, null))
  }
}

const rowOf = (text: string): HTMLElement =>
  screen.getByText(text, { selector: '.dp-text' }).closest('.dp-line') as HTMLElement
const gutter = (text: string, i: number): Element => rowOf(text).querySelectorAll('.dp-no')[i]
const input = () => screen.getByRole('textbox', { name: 'Message' })

afterEach(() => {
  for (const id of ['s1', 's2'])
    removeComments(
      id,
      getComments(id).map((c) => c.id)
    )
})

describe('review comments in the diff pane', () => {
  test('plus button adds a one-line comment', async () => {
    const user = userEvent.setup()
    setup()
    await screen.findByText('l13')
    await user.hover(rowOf('l13'))
    await user.click(within(rowOf('l13')).getByRole('button', { name: 'Comment on line 13' }))
    const box = screen.getByRole('textbox', { name: 'Comment' })
    expect(screen.getByText('Line 13')).toBeInTheDocument()
    await user.type(box, 'why{Enter}')
    expect(screen.queryByRole('textbox', { name: 'Comment' })).toBeNull()
    const card = document.querySelector('.dp-comment') as HTMLElement
    expect(card).toHaveTextContent('why')
    // the comment sits right under its line
    expect(rowOf('l13').nextElementSibling).toBe(card)
    expect(getComments('s1')[0]).toMatchObject({
      path: 'src/a.ts',
      startLine: 13,
      endLine: 13,
      side: 'new',
      kind: 'context',
      code: 'l13',
      body: 'why'
    })
  })

  test('Esc cancels, Shift+Enter makes a new line', async () => {
    const user = userEvent.setup()
    setup()
    await screen.findByText('l13')
    await user.click(within(rowOf('l13')).getByRole('button', { name: 'Comment on line 13' }))
    await user.type(screen.getByRole('textbox', { name: 'Comment' }), 'a{Escape}')
    expect(screen.queryByRole('textbox', { name: 'Comment' })).toBeNull()
    expect(getComments('s1')).toHaveLength(0)

    await user.click(within(rowOf('l13')).getByRole('button', { name: 'Comment on line 13' }))
    const box = screen.getByRole('textbox', { name: 'Comment' })
    await user.type(box, 'one{Shift>}{Enter}{/Shift}two')
    expect(box).toHaveValue('one\ntwo')
    expect(getComments('s1')).toHaveLength(0)
    await user.type(box, '{Enter}')
    expect(getComments('s1')[0].body).toBe('one\ntwo')
  })

  test('a removed line is commented on its old side', async () => {
    const user = userEvent.setup()
    setup()
    await screen.findByText('old14')
    await user.click(
      within(rowOf('old14')).getByRole('button', { name: 'Comment on removed line 14' })
    )
    await user.type(screen.getByRole('textbox', { name: 'Comment' }), 'gone{Enter}')
    expect(getComments('s1')[0]).toMatchObject({ side: 'old', kind: 'deletion', code: 'old14' })
  })

  test('dragging across the gutter comments a range', async () => {
    const user = userEvent.setup()
    setup()
    await screen.findByText('l13')
    await user.pointer([
      { keys: '[MouseLeft>]', target: gutter('l13', 1) },
      { target: gutter('l14', 1) },
      { keys: '[/MouseLeft]' }
    ])
    expect(screen.getByText('Lines 13–14')).toBeInTheDocument()
    await user.type(screen.getByRole('textbox', { name: 'Comment' }), 'both{Enter}')
    expect(getComments('s1')[0]).toMatchObject({
      startLine: 13,
      endLine: 14,
      code: 'l13\nold14\nl14'
    })
  })

  test('edit and delete', async () => {
    const user = userEvent.setup()
    setup()
    await screen.findByText('l13')
    await user.click(within(rowOf('l13')).getByRole('button', { name: 'Comment on line 13' }))
    await user.type(screen.getByRole('textbox', { name: 'Comment' }), 'first{Enter}')
    await user.click(screen.getByRole('button', { name: 'Edit comment' }))
    const box = screen.getByRole('textbox', { name: 'Comment' })
    expect(box).toHaveValue('first')
    await user.type(box, ' edit{Enter}')
    expect(getComments('s1')[0].body).toBe('first edit')
    expect(document.querySelector('.dp-comment')).toHaveTextContent('first edit')
    await user.click(screen.getByRole('button', { name: 'Delete comment' }))
    expect(document.querySelector('.dp-comment')).toBeNull()
    expect(getComments('s1')).toHaveLength(0)
  })

  test('split layout puts the comment under the right column', async () => {
    const user = userEvent.setup()
    setup(A, 'split')
    await screen.findAllByText('l13')
    const row = document.querySelectorAll('.dp-row')[2] as HTMLElement // old14 | l14
    await user.click(within(row).getByRole('button', { name: 'Comment on removed line 14' }))
    await user.type(screen.getByRole('textbox', { name: 'Comment' }), 'x{Enter}')
    const slot = document.querySelector('.dp-comment')?.closest('.dp-slot')
    expect(row.nextElementSibling).toContainElement(slot as HTMLElement)
    expect(slot).toHaveClass('left')
  })
})

describe('review comments and the composer', () => {
  async function two(user: ReturnType<typeof userEvent.setup>): Promise<void> {
    await screen.findByText('l13')
    for (const [line, body] of [
      ['13', 'q1'],
      ['15', 'q2']
    ]) {
      await user.click(
        within(rowOf(`l${line}`)).getByRole('button', { name: `Comment on line ${line}` })
      )
      await user.type(screen.getByRole('textbox', { name: 'Comment' }), `${body}{Enter}`)
    }
  }

  test('composer shows pending count and Clear removes it', async () => {
    const user = userEvent.setup()
    setup()
    await two(user)
    expect(screen.getByText('2 comments will be sent with your next message')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Clear' }))
    expect(screen.queryByText(/will be sent with your next message/)).toBeNull()
    expect(getComments('s1')).toHaveLength(0)
  })

  test('sending includes the block and clears the comments', async () => {
    const user = userEvent.setup()
    const { api } = setup()
    await two(user)
    const cs = getComments('s1')
    await user.type(input(), 'look{Enter}')
    expect(api.send).toHaveBeenCalledWith('s1', withComments(cs, 'look'))
    await waitFor(() => expect(getComments('s1')).toHaveLength(0))
    expect(screen.queryByText(/will be sent with your next message/)).toBeNull()
  })

  test('comments alone are enough to send', async () => {
    const user = userEvent.setup()
    const { api } = setup()
    await two(user)
    const cs = getComments('s1')
    await user.click(screen.getByRole('button', { name: 'Send' }))
    expect(api.send).toHaveBeenCalledWith('s1', withComments(cs, ''))
  })

  test('a failed send keeps the comments', async () => {
    const user = userEvent.setup()
    const { api } = setup()
    api.send.mockRejectedValue(new Error('offline'))
    await two(user)
    await user.type(input(), 'look{Enter}')
    expect(await screen.findByText('offline')).toBeInTheDocument()
    expect(getComments('s1')).toHaveLength(2)
    expect(input()).toHaveValue('look')
  })

  test('Ctrl+Enter in the pane sends now, with the typed text', async () => {
    const user = userEvent.setup()
    const { api } = setup()
    await two(user)
    const cs = getComments('s1')
    await user.type(input(), 'typed')
    ;(document.querySelector('.diff-file-head') as HTMLElement).focus()
    await user.keyboard('{Control>}{Enter}{/Control}')
    expect(api.send).toHaveBeenCalledWith('s1', withComments(cs, 'typed'))
  })

  test('Ctrl+Enter inside the comment box saves it and sends everything', async () => {
    const user = userEvent.setup()
    const { api } = setup()
    await screen.findByText('l13')
    await user.click(within(rowOf('l13')).getByRole('button', { name: 'Comment on line 13' }))
    await user.type(screen.getByRole('textbox', { name: 'Comment' }), 'now')
    await user.keyboard('{Control>}{Enter}{/Control}')
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(1))
    expect(api.send.mock.calls[0][1]).toContain('now')
    expect(api.send.mock.calls[0][1]).toContain('<review-comments>')
  })

  test('Ctrl+Enter with no comments does nothing', async () => {
    const user = userEvent.setup()
    const { api } = setup()
    await screen.findByText('l13')
    await user.type(input(), 'typed')
    ;(document.querySelector('.diff-file-head') as HTMLElement).focus()
    await user.keyboard('{Control>}{Enter}{/Control}')
    expect(api.send).not.toHaveBeenCalled()
  })

  test('the event only reaches the matching session', async () => {
    const user = userEvent.setup()
    const { api } = setup()
    await two(user)
    act(() => {
      window.dispatchEvent(new CustomEvent('agy:submit-comments', { detail: { sessionId: 'zz' } }))
    })
    expect(api.send).not.toHaveBeenCalled()
  })

  test('comments survive switching sessions', async () => {
    const user = userEvent.setup()
    const { show } = setup()
    await two(user)
    show('s2')
    await waitFor(() =>
      expect(screen.queryByText(/will be sent with your next message/)).toBeNull()
    )
    show('s1')
    expect(
      await screen.findByText('2 comments will be sent with your next message')
    ).toBeInTheDocument()
  })

  test('View opens the diff pane', async () => {
    const user = userEvent.setup()
    setup()
    await two(user)
    const open = vi.fn()
    window.addEventListener('agy:open-diff', open)
    await user.click(screen.getByRole('button', { name: 'View' }))
    window.removeEventListener('agy:open-diff', open)
    expect(open).toHaveBeenCalledTimes(1)
  })

  test('outdated comments move to the file top and still send their code', async () => {
    const user = userEvent.setup()
    const { api, refresh } = setup()
    await screen.findByText('l13')
    await user.click(within(rowOf('l13')).getByRole('button', { name: 'Comment on line 13' }))
    await user.type(screen.getByRole('textbox', { name: 'Comment' }), 'stale{Enter}')
    refresh(B, 1)
    await screen.findByText('unrelated')
    await waitFor(() => expect(getComments('s1')[0].outdated).toBe(true))
    const card = document.querySelector('.dp-comment') as HTMLElement
    expect(card).toHaveTextContent('Outdated')
    expect(card).toHaveTextContent('stale')
    expect(card.closest('.diff-file')?.querySelector('.dp-outdated')).toContainElement(card)
    await user.type(input(), 'go{Enter}')
    expect(api.send.mock.calls[0][1]).toContain('l13')
    expect(api.send.mock.calls[0][1]).toContain('stale')
  })
})

const addOn = async (
  user: ReturnType<typeof userEvent.setup>,
  line: string,
  body: string
): Promise<void> => {
  await user.click(
    within(rowOf(`l${line}`)).getByRole('button', { name: `Comment on line ${line}` })
  )
  await user.type(screen.getByRole('textbox', { name: 'Comment' }), `${body}{Enter}`)
}
const EMPTY = result([], '')
const pickScope = async (
  user: ReturnType<typeof userEvent.setup>,
  from: RegExp,
  to: string
): Promise<void> => {
  await user.click(screen.getByRole('button', { name: from }))
  await user.click(screen.getByRole('option', { name: to }))
}

describe('review comments: keyboard, outdated, orphans, in flight', () => {
  test('the plus button is focusable and Enter opens the comment box', async () => {
    const user = userEvent.setup()
    setup()
    await screen.findByText('l13')
    const plus = within(rowOf('l13')).getByRole('button', { name: 'Comment on line 13' })
    plus.focus()
    expect(plus).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(screen.getByRole('textbox', { name: 'Comment' })).toHaveFocus()
  })

  test('singular note for one comment', async () => {
    const user = userEvent.setup()
    setup()
    await screen.findByText('l13')
    await addOn(user, '13', 'solo')
    expect(screen.getByText('1 comment will be sent with your next message')).toBeInTheDocument()
    expect(screen.getByText('1 comment')).toBeInTheDocument()
  })

  test('a comment goes outdated when its lines leave the diff and returns to them', async () => {
    const user = userEvent.setup()
    const { api } = setup()
    await screen.findByText('l13')
    await addOn(user, '13', 'keep me')
    api.gitDiff.mockImplementation(async (_s: string, _c: string, req: { scope: string }) =>
      req.scope === 'uncommitted' ? EMPTY : A
    )
    await pickScope(user, /All changes/, 'Uncommitted')
    await waitFor(() => expect(getComments('s1')[0].outdated).toBe(true))
    // the file is gone from this diff: the comment is listed apart, with its path and lines
    const orphans = screen.getByRole('region', { name: 'Comments on files not in this diff' })
    expect(orphans).toHaveTextContent('src/a.ts:Line 13')
    expect(orphans).toHaveTextContent('keep me')

    await pickScope(user, /Uncommitted/, 'All changes')
    await screen.findByText('l13')
    await waitFor(() => expect(getComments('s1')[0].outdated).toBeFalsy())
    expect(getComments('s1')[0]).toMatchObject({ startLine: 13, endLine: 13 })
    expect(rowOf('l13').nextElementSibling).toHaveTextContent('keep me')
    expect(screen.queryByRole('region', { name: 'Comments on files not in this diff' })).toBeNull()
  })

  test('orphan comments can be edited and deleted one by one', async () => {
    const user = userEvent.setup()
    const { api } = setup()
    await screen.findByText('l13')
    await addOn(user, '13', 'one')
    await addOn(user, '15', 'two')
    api.gitDiff.mockResolvedValue(EMPTY)
    await pickScope(user, /All changes/, 'Uncommitted')
    const orphans = await screen.findByRole('region', {
      name: 'Comments on files not in this diff'
    })
    expect(within(orphans).getAllByRole('button', { name: 'Delete comment' })).toHaveLength(2)
    await user.click(within(orphans).getAllByRole('button', { name: 'Edit comment' })[0])
    await user.type(within(orphans).getByRole('textbox', { name: 'Comment' }), ' more{Enter}')
    expect(getComments('s1')[0].body).toBe('one more')
    await user.click(within(orphans).getAllByRole('button', { name: 'Delete comment' })[1])
    expect(getComments('s1').map((c) => c.body)).toEqual(['one more'])
  })

  test('the same snippet shifted a little is moved, not outdated', async () => {
    const user = userEvent.setup()
    const { refresh } = setup()
    await screen.findByText('l13')
    await addOn(user, '13', 'follow')
    refresh(
      result([stat('src/a.ts')], patch('src/a.ts', ' l12\n l13\n l14\n', '@@ -22,3 +22,3 @@')),
      1
    )
    await waitFor(() => expect(getComments('s1')[0].startLine).toBe(23))
    expect(getComments('s1')[0].outdated).toBeFalsy()
    expect(rowOf('l13').nextElementSibling).toHaveTextContent('follow')
  })

  test('a comment added while a send is in flight survives it', async () => {
    const user = userEvent.setup()
    const { api } = setup()
    let done!: (v: 'sent') => void
    api.send.mockReturnValue(new Promise((r) => (done = r)))
    await screen.findByText('l13')
    await addOn(user, '13', 'first')
    await user.click(screen.getByRole('button', { name: 'Send' }))
    expect(api.send).toHaveBeenCalledTimes(1)
    // the only comment is on its way: nothing left to send
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
    await addOn(user, '15', 'second')
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled()
    await act(async () => done('sent'))
    await waitFor(() => expect(getComments('s1').map((c) => c.body)).toEqual(['second']))
  })

  test('dragging from one file to another comments nothing', async () => {
    const user = userEvent.setup()
    setup(
      result(
        [stat('src/a.ts'), stat('src/b.ts')],
        patch('src/a.ts', ' aaa\n', '@@ -1,1 +1,1 @@') +
          '\n' +
          patch('src/b.ts', ' bbb\n', '@@ -1,1 +1,1 @@')
      )
    )
    await screen.findByText('aaa')
    await user.pointer([
      { keys: '[MouseLeft>]', target: gutter('aaa', 1) },
      { target: gutter('bbb', 1) },
      { keys: '[/MouseLeft]' }
    ])
    expect(screen.queryByRole('textbox', { name: 'Comment' })).toBeNull()
    expect(getComments('s1')).toHaveLength(0)
  })
})
