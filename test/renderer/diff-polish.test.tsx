import { readFileSync } from 'fs'
import { resolve } from 'path'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'
import App from '../../src/renderer/src/App'
import { CodeInk } from '../../src/renderer/src/components/CodeInk'
import { DiffLines } from '../../src/renderer/src/components/diff/DiffLines'
import { DiffPane } from '../../src/renderer/src/components/diff/DiffPane'
import { TurnChanges } from '../../src/renderer/src/components/TurnChanges'
import { WorkspaceDesign } from '../../src/renderer/src/design/WorkspaceDesign'
import { OpenDiffContext } from '../../src/renderer/src/file-links'
import { I18nContext, makeI18n } from '../../src/renderer/src/i18n'
import { DEFAULT_SETTINGS } from '../../src/shared/app-settings'
import type { DiffFile, DiffResult, FileStat } from '../../src/shared/git-types'
import { fakeApi, turn1View } from './helpers'

function withMatchMedia(fn: () => void): void {
  vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), { matches: false }))
  try {
    fn()
  } finally {
    vi.unstubAllGlobals()
  }
}

describe('multi-language Prism highlighter', () => {
  test.each([
    ['rust', 'fn main() { let x: i32 = 42; // hi\n let s = "ok"; }', '.code-keyword', 'fn'],
    ['rs', 'pub struct App { count: usize }', '.code-keyword', 'struct'],
    ['go', 'package main\nfunc add(a int) int { return a + 1 }', '.code-keyword', 'package'],
    ['c', '#include <stdio.h>\nint main(void) { return 0; }', '.code-keyword', '#include'],
    ['h', 'typedef struct Node Node;', '.code-keyword', 'typedef'],
    ['cpp', 'std::vector<int> v; class Foo {};', '.code-keyword', 'class'],
    ['hpp', 'namespace core { class Bar {}; }', '.code-name', 'Bar'],
    ['css', '.card { color: #fff; } @media (min-width: 1px) {}', '.code-name', '.card'],
    ['html', '<div class="x"><!-- note -->hi</div>', '.code-keyword', '<div'],
    ['htm', '<section id="top">ok</section>', '.code-name', 'id'],
    ['yaml', 'name: app\nenabled: true\ncount: 3 # note', '.code-name', 'name'],
    ['yml', 'mode: strict\nretries: 2', '.code-value', '2'],
    ['sql', 'SELECT id FROM users WHERE age >= 18; -- c', '.code-keyword', 'SELECT'],
    ['diff', '@@ -1,2 +1,2 @@\n-old\n+new\n ctx', '.code-del', '-old'],
    ['patch', '@@ -1 +1 @@\n-before\n+after', '.code-value', '+after'],
    ['TS', 'const n = 1', '.code-keyword', 'const']
  ])('highlights %s tokens via shared CodeInk', (language, text, selector, expected) => {
    withMatchMedia(() => {
      const { container } = render(
        <WorkspaceDesign>
          <code>
            <CodeInk text={text} language={language} />
          </code>
        </WorkspaceDesign>
      )
      const tokens = [...container.querySelectorAll(selector)].map((n) => n.textContent?.trim())
      expect(tokens).toContain(expected)
      expect(container.querySelector('code')?.textContent).toBe(text)
    })
  })

  test('renders HTML markup safely without injecting executable DOM elements', () => {
    withMatchMedia(() => {
      const payload = '<script>window.__xss = 1</script>'
      const { container } = render(
        <WorkspaceDesign>
          <code>
            <CodeInk text={payload} language="html" />
          </code>
        </WorkspaceDesign>
      )
      expect(container.querySelector('script')).toBeNull()
      expect(container.querySelector('code')?.textContent).toBe(payload)
    })
  })
})

const NO_ACTIONS = {
  sessionId: 's1',
  add: vi.fn(),
  update: vi.fn(),
  remove: vi.fn()
}

describe('DiffLines syntax highlighting with word-diff marks', () => {
  const tsFile: DiffFile = {
    path: 'src/retry.ts',
    status: 'M',
    additions: 1,
    deletions: 1,
    binary: false,
    patchBytes: 100,
    hunks: [
      {
        header: '@@ -1,2 +1,2 @@',
        oldStart: 1,
        newStart: 1,
        lines: [
          { kind: 'ctx', text: 'export function retry() {', oldNo: 1, newNo: 1 },
          { kind: 'del', text: '  const tries = 2', oldNo: 2 },
          { kind: 'add', text: '  const tries = 5', newNo: 2 }
        ]
      }
    ]
  }

  test.each(['unified', 'split'] as const)(
    'highlights syntax tokens and preserves <mark> word highlights in %s layout',
    (layout) => {
      withMatchMedia(() => {
        const { container } = render(
          <WorkspaceDesign>
            <DiffLines
              file={tsFile}
              layout={layout}
              wordHighlight
              comments={[]}
              actions={NO_ACTIONS}
            />
          </WorkspaceDesign>
        )
        const keywords = [...container.querySelectorAll('.code-keyword')].map((n) => n.textContent)
        expect(keywords).toContain('export')
        expect(keywords).toContain('function')
        expect(keywords).toContain('const')
        const marks = [...container.querySelectorAll('mark')].map((m) => m.textContent)
        expect(marks).toEqual(['2', '5'])
        // Changed number inside <mark> keeps its syntax class.
        expect(container.querySelector('mark .code-value')?.textContent).toBe('2')
      })
    }
  )

  test('isolates old and new sides so a deleted comment opener does not color added lines', () => {
    const commentFile: DiffFile = {
      path: 'src/a.ts',
      status: 'M',
      additions: 1,
      deletions: 1,
      binary: false,
      patchBytes: 80,
      hunks: [
        {
          header: '@@ -1,2 +1,2 @@',
          oldStart: 1,
          newStart: 1,
          lines: [
            { kind: 'del', text: '/* unclosed comment', oldNo: 1 },
            { kind: 'add', text: 'const ok = 1', newNo: 1 },
            { kind: 'ctx', text: 'return ok', oldNo: 2, newNo: 2 }
          ]
        }
      ]
    }
    withMatchMedia(() => {
      const { container } = render(
        <WorkspaceDesign>
          <DiffLines file={commentFile} layout="unified" comments={[]} actions={NO_ACTIONS} />
        </WorkspaceDesign>
      )
      const lines = container.querySelectorAll('.dp-line')
      expect(lines[0].querySelector('.code-comment')?.textContent).toContain('/* unclosed comment')
      expect(lines[1].querySelector('.code-keyword')?.textContent).toBe('const')
      expect(lines[1].querySelector('.code-comment')).toBeNull()
    })
  })

  test('renders HTML diff lines without injecting raw HTML or XSS elements', () => {
    const htmlFile: DiffFile = {
      path: 'index.html',
      status: 'M',
      additions: 1,
      deletions: 1,
      binary: false,
      patchBytes: 80,
      hunks: [
        {
          header: '@@ -1 +1 @@',
          oldStart: 1,
          newStart: 1,
          lines: [
            { kind: 'del', text: '<img src=x onerror=alert(1)>', oldNo: 1 },
            { kind: 'add', text: '<img src=x onerror=alert(2)>', newNo: 1 }
          ]
        }
      ]
    }
    withMatchMedia(() => {
      const { container } = render(
        <WorkspaceDesign>
          <DiffLines
            file={htmlFile}
            layout="unified"
            wordHighlight
            comments={[]}
            actions={NO_ACTIONS}
          />
        </WorkspaceDesign>
      )
      expect(container.querySelector('img')).toBeNull()
      expect([...container.querySelectorAll('mark')].map((m) => m.textContent)).toEqual(['1', '2'])
      expect(container.querySelector('.code-keyword')?.textContent).toContain('<img')
    })
  })
})

describe('split-diff center divider CSS', () => {
  test('keeps a crisp 1px --border-strong left border on .dp-cell.right without visual.css removing it', () => {
    const styles = readFileSync(resolve(process.cwd(), 'src/renderer/src/styles.css'), 'utf8')
    const visual = readFileSync(
      resolve(process.cwd(), 'src/renderer/src/design/visual.css'),
      'utf8'
    )
    expect(styles).toMatch(
      /\.dp-cell\.right\s*\{[^}]*border-left:\s*1px solid var\(--border-strong\)/
    )
    expect(visual).not.toMatch(/\.dp-cell\.right\s*\{[^}]*border-left:\s*0/)
  })
})

const REPO = {
  kind: 'repo' as const,
  root: 'C:\\work\\proj',
  commonDir: 'x',
  branch: 'feat',
  head: 'abc'
}

const makeStat = (path: string, extra: Partial<FileStat> = {}): FileStat => ({
  path,
  status: 'M',
  additions: 1,
  deletions: 1,
  binary: false,
  untracked: false,
  ...extra
})

const makeResult = (files: FileStat[], patch: string): DiffResult => ({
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
  additions: files.reduce((n, f) => n + f.additions, 0),
  deletions: files.reduce((n, f) => n + f.deletions, 0),
  dirty: true,
  patch
})

const TWO_FILE_PATCH = [
  'diff --git a/a.ts b/a.ts',
  '--- a/a.ts',
  '+++ b/a.ts',
  '@@ -1 +1 @@',
  '-old a1',
  '+new a1',
  '@@ -10 +10 @@',
  '-old a2',
  '+new a2',
  'diff --git a/b.ts b/b.ts',
  '--- a/b.ts',
  '+++ b/b.ts',
  '@@ -1 +1 @@',
  '-old b1',
  '+new b1'
].join('\n')

describe('per-session Viewed checkboxes', () => {
  test('tracks viewed state per session, updates progress, and localizes in EN/ZH', async () => {
    const user = userEvent.setup()
    const api = fakeApi()
    const diff = makeResult([makeStat('a.ts'), makeStat('b.ts')], TWO_FILE_PATCH)
    api.gitDiff.mockResolvedValue(diff)
    const viewUi = (sessionId: string, lang: 'en' | 'zh' = 'en') => (
      <I18nContext.Provider value={makeI18n(lang, () => {})}>
        <DiffPane
          api={api}
          view={{ ...turn1View(), sessionId }}
          summary={null}
          onClose={vi.fn()}
          settings={DEFAULT_SETTINGS.diff}
          onSettings={vi.fn()}
        />
      </I18nContext.Provider>
    )

    const { rerender } = render(viewUi('s-a'))
    await screen.findByText('a.ts')
    expect(screen.getByText('Viewed 0/2')).toBeInTheDocument()

    const aBox = screen.getByRole('checkbox', { name: 'Mark a.ts as viewed' })
    await user.click(aBox)
    expect(aBox).toBeChecked()
    expect(screen.getByText('Viewed 1/2')).toBeInTheDocument()
    // Checking Viewed does not collapse the file body.
    expect(screen.getByRole('button', { name: /a\.ts/ })).toHaveAttribute('aria-expanded', 'true')

    // Switch to another session: a.ts is NOT viewed there.
    rerender(viewUi('s-b'))
    await screen.findByText('Viewed 0/2')
    expect(screen.getByRole('checkbox', { name: 'Mark a.ts as viewed' })).not.toBeChecked()

    // Switch back to session s-a: a.ts stays viewed and localizes in Chinese.
    rerender(viewUi('s-a', 'zh'))
    await screen.findByText('已阅 1/2')
    expect(screen.getByRole('checkbox', { name: '标记 a.ts 为已阅' })).toBeChecked()
  })

  test('counts only viewed files present in the current diff list', async () => {
    const user = userEvent.setup()
    const api = fakeApi()
    api.gitDiff.mockResolvedValueOnce(
      makeResult([makeStat('a.ts'), makeStat('b.ts')], TWO_FILE_PATCH)
    )
    const ui = (stamp: string) => (
      <I18nContext.Provider value={makeI18n('en', () => {})}>
        <DiffPane
          api={api}
          view={turn1View()}
          summary={{
            repo: REPO,
            base: makeResult([], '').base,
            files: [],
            additions: 0,
            deletions: 0,
            dirty: true,
            stamp
          }}
          onClose={vi.fn()}
          settings={DEFAULT_SETTINGS.diff}
          onSettings={vi.fn()}
        />
      </I18nContext.Provider>
    )
    const { rerender } = render(ui('one'))
    await screen.findByText('a.ts')
    await user.click(screen.getByRole('checkbox', { name: 'Mark a.ts as viewed' }))
    await user.click(screen.getByRole('checkbox', { name: 'Mark b.ts as viewed' }))
    expect(screen.getByText('Viewed 2/2')).toBeInTheDocument()

    api.gitDiff.mockResolvedValueOnce(
      makeResult(
        [makeStat('b.ts')],
        [
          'diff --git a/b.ts b/b.ts',
          '--- a/b.ts',
          '+++ b/b.ts',
          '@@ -1 +1 @@',
          '-old',
          '+new'
        ].join('\n')
      )
    )
    rerender(ui('two'))
    await screen.findByText('Viewed 1/1')
    expect(
      within(document.querySelector('[data-path="b.ts"]')!).getByRole('checkbox')
    ).toBeChecked()
  })
})

describe('j/k file and hunk keyboard stepping', () => {
  test('steps forward and backward across hunks, expands collapsed files, and scrolls into view', async () => {
    const user = userEvent.setup()
    const scroll = vi.fn()
    const original = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = scroll
    onTestFinished(() => {
      Element.prototype.scrollIntoView = original
    })
    const api = fakeApi()
    api.gitDiff.mockResolvedValue(
      makeResult(
        [makeStat('a.ts'), makeStat('bin.png', { binary: true }), makeStat('b.ts')],
        TWO_FILE_PATCH
      )
    )
    const { container } = render(
      <I18nContext.Provider value={makeI18n('en', () => {})}>
        <DiffPane
          api={api}
          view={turn1View()}
          summary={null}
          onClose={vi.fn()}
          settings={DEFAULT_SETTINGS.diff}
          onSettings={vi.fn()}
        />
      </I18nContext.Provider>
    )
    await screen.findByText('a.ts')
    // Collapse b.ts first so we verify stepping expands it.
    await user.click(screen.getByRole('button', { name: /b\.ts/ }))
    expect(screen.getByRole('button', { name: /b\.ts/ })).toHaveAttribute('aria-expanded', 'false')

    await user.keyboard('j')
    expect(container.querySelector('[data-hunk-key="a.ts#0"]')).toHaveClass('active-hunk')
    expect(container.querySelector('[data-path="a.ts"]')).toHaveClass('active-file')
    expect(scroll).toHaveBeenCalled()

    await user.keyboard('j')
    expect(container.querySelector('[data-hunk-key="a.ts#1"]')).toHaveClass('active-hunk')

    // Binary hunkless file is still steppable cleanly.
    await user.keyboard('j')
    expect(container.querySelector('[data-path="bin.png"]')).toHaveClass('active-file')

    // Next step expands collapsed b.ts and activates its hunk.
    await user.keyboard('j')
    expect(screen.getByRole('button', { name: /b\.ts/ })).toHaveAttribute('aria-expanded', 'true')
    expect(container.querySelector('[data-hunk-key="b.ts#0"]')).toHaveClass('active-hunk')

    // Wraps forward to a.ts#0, and backward with k returns to b.ts#0.
    await user.keyboard('j')
    expect(container.querySelector('[data-hunk-key="a.ts#0"]')).toHaveClass('active-hunk')
    await user.keyboard('k')
    expect(container.querySelector('[data-hunk-key="b.ts#0"]')).toHaveClass('active-hunk')
  })

  test('ignores j/k inside editable controls, hidden pane, modifiers, or open dialogs', async () => {
    const user = userEvent.setup()
    const api = fakeApi()
    api.gitDiff.mockResolvedValue(makeResult([makeStat('a.ts'), makeStat('b.ts')], TWO_FILE_PATCH))
    const { container, rerender } = render(
      <I18nContext.Provider value={makeI18n('en', () => {})}>
        <input aria-label="search" />
        <textarea aria-label="prompt" />
        <select aria-label="mode">
          <option value="a">A</option>
        </select>
        <div contentEditable="true" aria-label="rich" />
        <DiffPane
          api={api}
          view={turn1View()}
          summary={null}
          onClose={vi.fn()}
          settings={DEFAULT_SETTINGS.diff}
          onSettings={vi.fn()}
        />
      </I18nContext.Provider>
    )
    await screen.findByText('a.ts')

    for (const label of ['search', 'prompt', 'rich']) {
      await user.click(screen.getByLabelText(label))
      await user.keyboard('jk')
      expect(container.querySelector('.active-file')).toBeNull()
    }
    screen.getByLabelText('mode').focus()
    await user.keyboard('j')
    expect(container.querySelector('.active-file')).toBeNull()

    // Modifier keys never trigger stepping.
    screen.getByRole('region', { name: 'Diff' }).focus()
    await user.keyboard('{Control>}j{/Control}')
    expect(container.querySelector('.active-file')).toBeNull()

    // Hidden pane ignores j/k.
    rerender(
      <I18nContext.Provider value={makeI18n('en', () => {})}>
        <DiffPane
          hidden
          api={api}
          view={turn1View()}
          summary={null}
          onClose={vi.fn()}
          settings={DEFAULT_SETTINGS.diff}
          onSettings={vi.fn()}
        />
      </I18nContext.Provider>
    )
    await user.keyboard('j')
    expect(container.querySelector('.active-file')).toBeNull()
  })
})

describe('TurnChanges jump-to-Diff and read-only boundary', () => {
  test('clicking a TurnChanges file row invokes OpenDiffContext for both LCS and fallback views', async () => {
    const user = userEvent.setup()
    const onOpenDiff = vi.fn()
    const large = { path: 'big.ts', oldText: 'a\n'.repeat(1100), newText: 'b\n'.repeat(1100) }
    render(
      <I18nContext.Provider value={makeI18n('en', () => {})}>
        <OpenDiffContext.Provider value={onOpenDiff}>
          <TurnChanges diffs={[{ path: 'src/a.ts', oldText: 'old\n', newText: 'new\n' }, large]} />
        </OpenDiffContext.Provider>
      </I18nContext.Provider>
    )
    await user.click(screen.getByRole('button', { name: /Changed 2 files/ }))
    await user.click(screen.getByRole('button', { name: 'src/a.ts' }))
    expect(onOpenDiff).toHaveBeenCalledWith('src/a.ts')
    await user.click(screen.getByRole('button', { name: 'big.ts' }))
    expect(onOpenDiff).toHaveBeenCalledWith('big.ts')
  })

  test('clicking an absolute path in TurnChanges inside App opens DiffPane focused on the matching relative file and stays read-only', async () => {
    const user = userEvent.setup()
    const scroll = vi.fn()
    const original = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = scroll
    onTestFinished(() => {
      Element.prototype.scrollIntoView = original
    })
    const api = fakeApi()
    const diff = makeResult([makeStat('a.ts'), makeStat('b.ts')], TWO_FILE_PATCH)
    const { patch: _p, ...summary } = diff
    void _p
    let eventCb: ((e: unknown) => void) | undefined
    api.onEvent.mockImplementation((cb) => {
      eventCb = cb as (e: unknown) => void
      return () => {}
    })
    api.listSessions.mockResolvedValue([{ sessionId: 'm', title: 'Mine', cwd: 'C:\\work\\proj' }])
    api.loadSession.mockImplementation(async (id: string) => {
      eventCb?.({ sessionId: id, type: 'host', event: { kind: 'turn_start', text: 'Update b.ts' } })
      eventCb?.({
        sessionId: id,
        type: 'update',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 't1',
          name: 'edit',
          kind: 'edit',
          status: 'completed',
          title: 'Edit b.ts',
          locations: [{ path: 'C:\\work\\proj\\b.ts' }],
          content: [
            { type: 'diff', path: 'C:\\work\\proj\\b.ts', oldText: 'old b1\n', newText: 'new b1\n' }
          ]
        }
      })
      eventCb?.({
        sessionId: id,
        type: 'update',
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Done.' } }
      })
      eventCb?.({
        sessionId: id,
        type: 'host',
        event: { kind: 'turn_end', result: { stopReason: 'end_turn' } }
      })
      return { sessionId: id, configOptions: [] }
    })
    api.gitChanges.mockResolvedValue(summary)
    api.gitDiff.mockResolvedValue(diff)

    render(<App api={api} />)
    await user.click(await screen.findByRole('button', { name: 'Mine' }))
    await user.click(await screen.findByRole('button', { name: /Changed 1 file/ }))
    await user.click(screen.getByRole('button', { name: 'C:\\work\\proj\\b.ts' }))

    const pane = await screen.findByRole('region', { name: 'Diff' })
    await waitFor(() =>
      expect(scroll.mock.contexts).toContain(pane.querySelector('[data-path="b.ts"]'))
    )
    // Strictly read-only: no stage, discard, or revert actions anywhere inside DiffPane.
    for (const label of [/stage/i, /discard/i, /revert/i, /unstage/i]) {
      expect(within(pane).queryByRole('button', { name: label })).toBeNull()
    }
  })
})
