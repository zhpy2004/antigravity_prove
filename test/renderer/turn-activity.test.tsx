import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Chat } from '../../src/renderer/src/components/Chat'
import { summarizeChanges } from '../../src/renderer/src/components/turn-changes'
import { FilePreviewContext } from '../../src/renderer/src/file-links'
import { I18nProvider } from '../../src/renderer/src/I18nProvider'
import { applyHostEvent, emptyView } from '../../src/shared/transcript'
import type { ToolItem, TranscriptItem } from '../../src/shared/types'
import { fakeApi, fx } from './helpers'

function tool(id: string, overrides: Partial<ToolItem> = {}): ToolItem {
  return {
    type: 'tool',
    name: 'read',
    id,
    title: id,
    kind: 'read',
    paths: [`${id}.ts`],
    diffs: [],
    status: 'completed',
    ...overrides
  }
}

const prompt: TranscriptItem = { type: 'user', id: 'q', text: 'Check files' }
const intro: TranscriptItem = { type: 'agent', id: 'a', text: 'First I will check.' }
const answer: TranscriptItem = { type: 'agent', id: 'b', text: 'All done.' }

test('live steps stream directly without an outer fold; completed turns fold everything before the final answer', async () => {
  const api = fakeApi()
  const user = userEvent.setup()
  const command = tool('test', { kind: 'execute', title: 'Run tests', paths: [] })
  const items: TranscriptItem[] = [
    prompt,
    intro,
    { type: 'thought', id: 'thought', text: 'Returned by the agent' },
    tool('one'),
    tool('two'),
    { type: 'agent', id: 'update', text: 'Running checks next.' },
    { ...command, status: 'in_progress' }
  ]
  const live = emptyView('s', { running: true, items })
  const { rerender } = render(<Chat view={live} api={api} />)
  expect(document.querySelector('.turn-activity')).toBeNull()
  expect(screen.getByText(intro.text)).toBeVisible()
  expect(screen.getByText('Running checks next.')).toBeVisible()
  expect(screen.getByText('Run tests')).toBeVisible()
  expect(screen.queryByLabelText('Working')).toBeNull()
  expect(screen.queryByText('Returned by the agent')).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Thought' }))
  expect(screen.getByText('Returned by the agent')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Read 2 files' }))
  expect(screen.getByRole('button', { name: /one\.ts/ })).toBeVisible()
  expect(screen.getByRole('button', { name: /two\.ts/ })).toBeVisible()
  expect(screen.queryByTestId('tool-row')).toBeInTheDocument()
  expect(screen.queryByText('Read one.ts')).toBeNull()
  const finished = applyHostEvent(
    { ...live, items: [...items.slice(0, -1), command, answer] },
    {
      kind: 'turn_end',
      durationMs: 84999,
      result: { stopReason: 'end_turn' }
    }
  )
  expect(prompt).not.toHaveProperty('durationMs')
  rerender(<Chat view={finished} api={api} />)
  const history = screen.getByRole('button', { name: 'Worked for 1m 24s' })
  expect(history).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByText(intro.text)).toBeNull()
  expect(screen.queryByText('Running checks next.')).toBeNull()
  expect(screen.getByText(answer.text)).toBeVisible()
  await user.click(history)
  expect(screen.getByText(intro.text)).toBeVisible()
  expect(screen.getByText('Running checks next.')).toBeVisible()
  expect(screen.getByText('Run tests')).toBeVisible()
  const next = applyHostEvent(finished, { kind: 'turn_start', text: 'Next' })
  rerender(<Chat view={next} api={api} />)
  expect(history).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByLabelText('Working')).toBeVisible()
  rerender(<Chat view={{ ...finished, sessionId: 'another' }} api={api} />)
  expect(screen.getByRole('button', { name: 'Worked for 1m 24s' })).toHaveAttribute(
    'aria-expanded',
    'false'
  )
})

test('failed tools, approvals, questions and notices stay in sequence outside activity', async () => {
  const view = emptyView('s', {
    items: [
      prompt,
      tool('one'),
      tool('failed', {
        status: 'failed',
        name: 'mcp_agyhost_update_plan',
        paths: [],
        kind: 'other'
      }),
      tool('test', { kind: 'execute', exitCode: 1, output: 'Failure log', paths: [] }),
      { type: 'permission', id: 'r', params: fx('permission-write.json') },
      { type: 'notice', id: 'n', text: 'Interrupted' },
      { type: 'ask', id: 'ask', questions: [{ question: 'Continue?', options: [] }] },
      tool('two'),
      answer
    ]
  })
  render(<Chat view={view} api={fakeApi()} />)
  expect(screen.getAllByRole('button', { name: 'Work details' })).toHaveLength(2)
  expect(screen.getByText('Failed')).toBeVisible()
  expect(screen.getByTestId('permission-card')).toBeVisible()
  expect(screen.getByText('Continue?')).toBeVisible()
  expect(screen.getByText('Interrupted')).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: /Exit code 1/ }))
  expect(screen.getByText(/Failure log/)).toBeVisible()
})

test('nothing to fold in a plain reply, no time guessed, no diff from a failed edit', () => {
  const view = emptyView('s', {
    items: [
      prompt,
      answer,
      tool('bad', {
        status: 'failed',
        diffs: [{ path: 'file', newText: 'never applied' }]
      })
    ]
  })
  render(<Chat view={view} api={fakeApi()} />)
  expect(screen.getByText(answer.text)).toBeVisible()
  expect(screen.queryByRole('button', { name: /Work details|Worked for|Changed/ })).toBeNull()
})

test('count only changed lines, merge a chain of edits and drop reverted files without mutating input', () => {
  const edits = [
    { path: 'a', oldText: 'one\r\ntwo\r\nthree\r\nfour\r\n', newText: '1\ntwo\n3\nfour\n' },
    { path: 'b', newText: 'first\n' },
    { path: 'a', oldText: '1\ntwo\n3\nfour\n', newText: '1\ntwo\n3\nfour\n5\n' },
    { path: 'b', oldText: 'first\n', newText: '' },
    { path: 'c', oldText: 'last line', newText: '' }
  ]
  const result = summarizeChanges(edits)
  expect(result.files).toBe(2)
  expect(result.totals).toEqual({ added: 3, removed: 3 })
  expect(result.edits[0].changes?.map((line) => line.text)).toEqual(['one', '1', 'three', '3', '5'])
  expect(edits[0].newText).toBe('1\ntwo\n3\nfour\n')
})

test('unrelated snippets count as one file and oversized comparisons omit totals', () => {
  const snippets = [
    { path: 'a', newText: 'one\n' },
    { path: 'a', oldText: 'two', newText: '' }
  ]
  expect(summarizeChanges(snippets)).toMatchObject({ files: 1, totals: { added: 1, removed: 1 } })
  const large = { path: 'huge', oldText: 'a\n'.repeat(1100), newText: 'b\n'.repeat(1100) }
  expect(summarizeChanges([...snippets, large]).totals).toBeUndefined()
})

test('any pending or in-progress tool in the current turn hides the generic spinner and exposes live-row details', async () => {
  const onOpenActivity = vi.fn()
  const cmd = tool('cmd', {
    kind: 'execute',
    status: 'pending',
    title: 'npm test -- git-service',
    paths: [],
    startedAt: Date.now()
  })
  const view = emptyView('s', {
    running: true,
    items: [
      prompt,
      cmd,
      tool('done-read', { status: 'completed' }),
      { type: 'thought', id: 'th', text: 'Waiting for tests' }
    ]
  })
  const { rerender } = render(<Chat view={view} api={fakeApi()} onOpenActivity={onOpenActivity} />)
  expect(screen.queryByLabelText('Working')).toBeNull()
  const row = screen.getAllByTestId('tool-row')[0]
  expect(row).toHaveClass('live-row')
  expect(within(row).getByText('npm test -- git-service')).toBeVisible()
  await userEvent.click(within(row).getByRole('button', { name: /Details/ }))
  expect(onOpenActivity).toHaveBeenCalledWith(expect.objectContaining({ id: 'cmd' }))

  const thinkingOnly = emptyView('s', {
    running: true,
    items: [prompt, { type: 'thought', id: 'th2', text: 'Considering options' }]
  })
  rerender(<Chat view={thinkingOnly} api={fakeApi()} />)
  expect(screen.getByLabelText('Working')).toHaveTextContent('Thinking…')
})

test('single-thought zero-tool finished turn uses one Thought disclosure even with durationMs', async () => {
  const view = emptyView('s', {
    items: [
      { ...prompt, durationMs: 4200 },
      { type: 'thought', id: 'th', text: 'Only one thought needed' },
      answer
    ]
  })
  render(<Chat view={view} api={fakeApi()} />)
  expect(screen.queryByRole('button', { name: /Worked for/ })).toBeNull()
  const toggle = screen.getByRole('button', { name: 'Thought' })
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await userEvent.click(toggle)
  expect(screen.getByText('Only one thought needed')).toBeVisible()
})

test('auto-approved permissions do not break adjacent same-kind tool grouping', async () => {
  const perm = {
    type: 'permission' as const,
    id: 'p-auto',
    resolution: 'auto' as const,
    params: {
      ...fx('permission-write.json'),
      toolCall: {
        toolCallId: 'two',
        name: 'read_file',
        kind: 'read' as const,
        title: 'Read two.ts'
      }
    }
  }
  const view = emptyView('s', {
    items: [prompt, tool('one'), perm, tool('two'), answer]
  })
  render(<Chat view={view} api={fakeApi()} />)
  await userEvent.click(screen.getByRole('button', { name: 'Work details' }))
  expect(screen.getByRole('button', { name: 'Read 2 files' })).toBeVisible()
  expect(screen.getByTestId('permission-card')).toHaveTextContent('Allowed automatically')
})

test('resolved manual approvals fold and answered asks stay inline without splitting a completed turn', async () => {
  const view = emptyView('s', {
    items: [
      { ...prompt, durationMs: 42000 },
      intro,
      tool('one'),
      {
        type: 'permission',
        id: 'p-manual',
        resolution: 'allowed',
        params: fx('permission-write.json')
      },
      {
        type: 'ask',
        id: 'ask-done',
        questions: [{ question: 'Delete logs?', options: [{ label: 'Keep' }] }],
        answers: { 'Delete logs?': 'Keep' }
      },
      tool('two'),
      answer
    ]
  })
  render(<Chat view={view} api={fakeApi()} />)
  const summary = screen.getByRole('button', { name: 'Worked for 42s' })
  expect(summary).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByRole('button', { name: 'Work details' })).toBeNull()
  expect(screen.queryByTestId('permission-card')).toBeNull()
  expect(screen.getByRole('button', { name: /Answered 1 question/ })).toBeVisible()
  await userEvent.click(summary)
  expect(screen.getByTestId('permission-card')).toHaveTextContent('Allowed')
  expect(screen.getByText('Read one.ts')).toBeVisible()
  expect(screen.getByText('Read two.ts')).toBeVisible()
})

test('trailing failed tool after final reply keeps turn-answer, changes card, and actions attached', () => {
  const view = emptyView('s', {
    items: [
      prompt,
      tool('edit-1', {
        kind: 'edit',
        paths: ['a.ts'],
        diffs: [{ path: 'a.ts', oldText: 'old\n', newText: 'new\n' }]
      }),
      answer,
      tool('lint', {
        kind: 'execute',
        exitCode: 1,
        output: 'Lint error',
        paths: []
      })
    ]
  })
  render(<Chat view={view} api={fakeApi()} />)
  const answerEl = document.querySelector('.msg.agent.turn-answer')
  expect(answerEl).not.toBeNull()
  expect(within(answerEl as HTMLElement).getByText(answer.text)).toBeVisible()
  expect(
    within(answerEl as HTMLElement).getByRole('button', { name: /Changed 1 file/ })
  ).toBeVisible()
  expect(within(answerEl as HTMLElement).getByRole('button', { name: 'Copy' })).toBeVisible()
  expect(screen.getByRole('button', { name: /Exit code 1/ })).toBeVisible()
})

test('expanding a read group shows deduplicated clickable file links with line ranges and no nested tool rows', async () => {
  const openPreview = vi.fn()
  const user = userEvent.setup()
  const view = emptyView('s', {
    items: [
      prompt,
      tool('r1', {
        paths: ['C:\\repo\\src\\SessionRail.tsx'],
        rawInput: { Path: 'C:\\repo\\src\\SessionRail.tsx', StartLine: 1, EndLine: 39 }
      }),
      tool('r2', {
        paths: ['C:\\repo\\src\\SessionRail.tsx'],
        rawInput: { Path: 'C:\\repo\\src\\SessionRail.tsx', StartLine: 1, EndLine: 39 }
      }),
      tool('r3', {
        paths: ['C:\\repo\\src\\WorkPanel.tsx'],
        rawInput: { path: 'C:\\repo\\src\\WorkPanel.tsx', startLine: 42 }
      }),
      answer
    ]
  })
  render(
    <FilePreviewContext.Provider value={openPreview}>
      <Chat view={view} api={fakeApi()} />
    </FilePreviewContext.Provider>
  )
  await user.click(screen.getByRole('button', { name: 'Work details' }))
  await user.click(screen.getByRole('button', { name: 'Read 2 files' }))
  const step = screen.getByRole('button', { name: 'Read 2 files' }).closest('.activity-step')!
  expect(within(step as HTMLElement).queryAllByTestId('tool-row')).toHaveLength(0)
  expect(
    within(step as HTMLElement).getAllByRole('button', { name: /SessionRail\.tsx/ })
  ).toHaveLength(1)
  const first = within(step as HTMLElement).getByRole('button', { name: /SessionRail\.tsx.*L1–39/ })
  const second = within(step as HTMLElement).getByRole('button', { name: /WorkPanel\.tsx.*L42/ })
  expect(first).toBeVisible()
  expect(second).toBeVisible()
  expect(step.textContent).not.toContain('"StartLine"')
  await user.click(first)
  expect(openPreview).toHaveBeenCalledWith(
    { path: 'C:\\repo\\src\\SessionRail.tsx', line: 1 },
    first
  )
})

test('expanding an edit group shows aggregated per-file diffs with line counts and no nested tool rows', async () => {
  const user = userEvent.setup()
  const view = emptyView('s', {
    items: [
      prompt,
      tool('e1', {
        kind: 'edit',
        paths: ['src/SessionRail.tsx'],
        diffs: [{ path: 'src/SessionRail.tsx', oldText: 'a\n', newText: 'a\nb\n' }],
        rawInput: { Path: 'src/SessionRail.tsx', rawMarker: 'SECRET_EDIT_PARAM' }
      }),
      tool('e2', {
        kind: 'edit',
        paths: ['src/SessionRail.tsx'],
        diffs: [{ path: 'src/SessionRail.tsx', oldText: 'a\nb\n', newText: 'a\nb\nc\n' }]
      }),
      tool('e3', {
        kind: 'edit',
        paths: ['src/turn-activity.ts'],
        diffs: [{ path: 'src/turn-activity.ts', oldText: 'old\n', newText: 'new\n' }]
      }),
      answer
    ]
  })
  render(<Chat view={view} api={fakeApi()} />)
  await user.click(screen.getByRole('button', { name: 'Work details' }))
  const toggle = screen.getByRole('button', { name: 'Edited 2 files' })
  await user.click(toggle)
  const step = toggle.closest('.activity-step') as HTMLElement
  expect(within(step).queryAllByTestId('tool-row')).toHaveLength(0)
  const boxes = step.querySelectorAll('.diff-box')
  expect(boxes).toHaveLength(2)
  expect(boxes[0]).toHaveTextContent('src/SessionRail.tsx')
  expect(boxes[0]).toHaveTextContent('+2')
  expect(boxes[0]).toHaveTextContent('b')
  expect(boxes[0]).toHaveTextContent('c')
  expect(boxes[1]).toHaveTextContent('src/turn-activity.ts')
  expect(boxes[1]).toHaveTextContent('+1')
  expect(boxes[1]).toHaveTextContent('−1')
  expect(step.textContent).not.toContain('SECRET_EDIT_PARAM')
})

test('expanding a command group shows command lines, concise output summaries, and optional detail hooks', async () => {
  const onOpenActivity = vi.fn()
  const user = userEvent.setup()
  const view = emptyView('s', {
    items: [
      prompt,
      tool('c1', {
        kind: 'execute',
        title: 'Run tests',
        paths: [],
        exitCode: 0,
        output:
          'Created At: 2026-12-20T01:00:00Z\nCommand exited with code 0.\n\nCommand output:\n34/34 passed\r\n',
        rawInput: { CommandLine: 'npm test -- git-service', WaitMsBeforeAsync: 5000 }
      }),
      tool('c2', {
        kind: 'execute',
        title: 'Lint',
        paths: [],
        exitCode: 0,
        output: 'line1\nline2\nline3\nline4\nline5\nline6',
        rawInput: { command: 'npm run lint' }
      }),
      answer
    ]
  })
  const { rerender } = render(<Chat view={view} api={fakeApi()} onOpenActivity={onOpenActivity} />)
  await user.click(screen.getByRole('button', { name: 'Work details' }))
  const toggle = screen.getByRole('button', { name: 'Ran 2 commands' })
  await user.click(toggle)
  const step = toggle.closest('.activity-step') as HTMLElement
  expect(within(step).queryAllByTestId('tool-row')).toHaveLength(0)
  const entries = step.querySelectorAll('.cmd-entry')
  expect(entries).toHaveLength(2)
  expect(entries[0]).toHaveTextContent('npm test -- git-service')
  expect(entries[0]).toHaveTextContent('Exit code 0')
  expect(entries[0]).toHaveTextContent('34/34 passed')
  expect(entries[0].textContent).not.toContain('Created At:')
  expect(entries[1]).toHaveTextContent('npm run lint')
  expect(entries[1].textContent).not.toContain('line6')
  expect(step.textContent).not.toContain('WaitMsBeforeAsync')
  await user.click(within(entries[0] as HTMLElement).getByRole('button', { name: /Open detail/ }))
  expect(onOpenActivity).toHaveBeenCalledWith(expect.objectContaining({ id: 'c1' }))
  await user.click(within(entries[1] as HTMLElement).getByRole('button', { name: 'Show all' }))
  expect(entries[1]).toHaveTextContent('line6')

  rerender(<Chat view={view} api={fakeApi()} />)
  expect(within(step).queryByRole('button', { name: /Open detail/ })).toBeNull()
})

test('expanding a search group shows queries, hit summaries, and clickable paths with no nested tool rows', async () => {
  const openPreview = vi.fn()
  const user = userEvent.setup()
  const view = emptyView('s', {
    items: [
      prompt,
      tool('s1', {
        kind: 'search',
        title: 'Search turnRows',
        paths: [],
        output: 'Chat.tsx:317:const activeStep\nturn-activity.ts:39:export function turnRows',
        rawInput: { Query: 'turnRows', SearchPath: 'src/renderer', extraFlag: 'HIDDEN_SEARCH_RAW' }
      }),
      tool('s2', {
        kind: 'search',
        title: 'Find rail files',
        paths: ['src/renderer/src/components/SessionRail.tsx'],
        rawInput: { pattern: 'SessionRail' }
      }),
      answer
    ]
  })
  render(
    <FilePreviewContext.Provider value={openPreview}>
      <Chat view={view} api={fakeApi()} />
    </FilePreviewContext.Provider>
  )
  await user.click(screen.getByRole('button', { name: 'Work details' }))
  const toggle = screen.getByRole('button', { name: 'Searched 2 times' })
  await user.click(toggle)
  const step = toggle.closest('.activity-step') as HTMLElement
  expect(within(step).queryAllByTestId('tool-row')).toHaveLength(0)
  const entries = step.querySelectorAll('.cmd-entry')
  expect(entries).toHaveLength(2)
  expect(entries[0]).toHaveTextContent('turnRows')
  expect(entries[0]).toHaveTextContent('src/renderer')
  expect(entries[0]).toHaveTextContent('2 hits')
  expect(entries[0]).toHaveTextContent('Chat.tsx:317')
  expect(entries[1]).toHaveTextContent('SessionRail')
  expect(step.textContent).not.toContain('HIDDEN_SEARCH_RAW')
  const fileBtn = within(entries[1] as HTMLElement).getByRole('button', {
    name: /SessionRail\.tsx/
  })
  await user.click(fileBtn)
  expect(openPreview).toHaveBeenCalledWith(
    { path: 'src/renderer/src/components/SessionRail.tsx', line: undefined },
    fileBtn
  )
})

test('raw parameters stay hidden by default across steps including other tools, and toggle cleanly', async () => {
  const user = userEvent.setup()
  const view = emptyView('s', {
    items: [
      prompt,
      { type: 'thought', id: 'th', text: 'Direct thought body' },
      tool('ping', {
        kind: 'other',
        name: 'mcp_probe_ping',
        title: 'Ping probe MCP',
        paths: [],
        rawInput: { message: 'hello-mcp', nested: true }
      }),
      tool('cmd-no-raw', {
        kind: 'execute',
        title: 'No raw input',
        paths: [],
        exitCode: 0
      }),
      answer
    ]
  })
  render(<Chat view={view} api={fakeApi()} />)
  await user.click(screen.getByRole('button', { name: 'Work details' }))

  const thoughtToggle = screen.getByRole('button', { name: 'Thought' })
  await user.click(thoughtToggle)
  const thoughtBody = thoughtToggle.closest('.activity-step')!.querySelector('.step-body')
  expect(thoughtBody).not.toBeNull()
  expect(thoughtBody).toHaveTextContent('Direct thought body')

  const pingToggle = screen.getByRole('button', { name: 'Ping probe MCP' })
  await user.click(pingToggle)
  const pingStep = pingToggle.closest('.activity-step') as HTMLElement
  expect(pingStep.textContent).not.toContain('hello-mcp')
  const rawBtn = within(pingStep).getByRole('button', { name: 'View raw parameters' })
  expect(rawBtn).toHaveAttribute('aria-expanded', 'false')
  await user.click(rawBtn)
  expect(rawBtn).toHaveAttribute('aria-expanded', 'true')
  expect(rawBtn).toHaveTextContent('Hide raw parameters')
  expect(pingStep.querySelector('.raw-json')).toHaveTextContent('"message": "hello-mcp"')
  await user.click(rawBtn)
  expect(pingStep.querySelector('.raw-json')).toBeNull()

  const cmdToggle = screen.getByRole('button', { name: 'No raw input' })
  await user.click(cmdToggle)
  expect(
    within(cmdToggle.closest('.activity-step') as HTMLElement).queryByRole('button', {
      name: 'View raw parameters'
    })
  ).toBeNull()
})

test('turn trail direct step labels and raw toggle render in Chinese', async () => {
  const onOpenActivity = vi.fn()
  const user = userEvent.setup()
  const view = emptyView('s', {
    items: [
      prompt,
      tool('s1', {
        kind: 'search',
        title: 'Search turnRows',
        paths: [],
        output: 'a.ts:1:turnRows\nb.ts:2:turnRows',
        rawInput: { Query: 'turnRows' }
      }),
      tool('c1', {
        kind: 'execute',
        title: 'Run vitest',
        paths: [],
        exitCode: 0,
        output: 'PASS',
        rawInput: { CommandLine: 'npm test' }
      }),
      answer
    ]
  })
  render(
    <I18nProvider initial="zh">
      <Chat view={view} api={fakeApi()} onOpenActivity={onOpenActivity} />
    </I18nProvider>
  )
  await user.click(screen.getByRole('button', { name: '执行过程' }))
  await user.click(screen.getByRole('button', { name: 'Search turnRows' }))
  expect(screen.getByText('命中 2 处')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Run vitest' }))
  expect(screen.getByText('退出码 0')).toBeVisible()
  expect(screen.getByRole('button', { name: '在右侧查看详情' })).toBeVisible()
  const rawBtns = screen.getAllByRole('button', { name: '查看原始参数' })
  expect(rawBtns).toHaveLength(2)
  await user.click(rawBtns[1])
  expect(screen.getByRole('button', { name: '收起原始参数' })).toBeVisible()
})

test('completed invoke_subagent step inside expanded Turn Trail exposes detail link when onOpenActivity is provided', async () => {
  const onOpenActivity = vi.fn()
  const user = userEvent.setup()
  const view = emptyView('s', {
    items: [
      prompt,
      tool('sub-call', {
        kind: 'other',
        name: 'invoke_subagent',
        title: 'Run Rail Auditor',
        paths: [],
        rawInput: { Role: 'Rail Auditor', TypeName: 'research', Prompt: 'Audit the rail' }
      }),
      answer
    ]
  })
  render(<Chat view={view} api={fakeApi()} onOpenActivity={onOpenActivity} />)
  await user.click(screen.getByRole('button', { name: 'Work details' }))
  await user.click(screen.getByRole('button', { name: 'Run Rail Auditor' }))
  await user.click(screen.getByRole('button', { name: /Open detail/ }))
  expect(onOpenActivity).toHaveBeenCalledWith(expect.objectContaining({ id: 'sub-call' }))
})

test('16 concurrent parallel tool calls aggregate and expand cleanly inside Turn Trail (live and folded)', async () => {
  const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  const user = userEvent.setup()
  const liveCalls = Array.from({ length: 16 }, (_, idx) =>
    tool(`p${idx + 1}`, {
      kind: 'read',
      status: 'in_progress',
      title: `Read mod-${idx + 1}.ts`,
      paths: [`C:\\repo\\mod-${idx + 1}.ts`],
      rawInput: { Path: `C:\\repo\\mod-${idx + 1}.ts`, StartLine: idx + 1 }
    })
  )
  const completedCalls = liveCalls.map((c) => ({ ...c, status: 'completed' as const }))
  const liveView = emptyView('s16', { running: true, items: [prompt, ...liveCalls] })
  const { rerender } = render(<Chat view={liveView} api={fakeApi()} />)
  expect(screen.getAllByTestId('tool-row')).toHaveLength(16)

  const finishedView = applyHostEvent(
    emptyView('s16', { running: true, items: [prompt, ...completedCalls, answer] }),
    { kind: 'turn_end', durationMs: 5000, result: { stopReason: 'end_turn' } }
  )
  rerender(<Chat view={finishedView} api={fakeApi()} />)
  const summary = screen.getByRole('button', { name: 'Worked for 5s' })
  await user.click(summary)
  const readGroup = screen.getByRole('button', { name: 'Read 16 files' })
  await user.click(readGroup)
  const step = readGroup.closest('.activity-step') as HTMLElement
  for (let i = 1; i <= 16; i++) {
    expect(within(step).getByRole('button', { name: new RegExp(`mod-${i}\\.ts`) })).toBeVisible()
  }
  const keyWarnings = errSpy.mock.calls.filter((args) => /same key/i.test(String(args[0])))
  expect(keyWarnings).toEqual([])
  errSpy.mockRestore()
})

test('16 concurrent command calls aggregate into Ran 16 commands and expand all entries', async () => {
  const user = userEvent.setup()
  const commands = Array.from({ length: 16 }, (_, idx) =>
    tool(`cmd-${idx + 1}`, {
      kind: 'execute',
      status: 'completed',
      title: `Run task ${idx + 1}`,
      paths: [],
      exitCode: 0,
      output: `ok-${idx + 1}`,
      rawInput: { CommandLine: `npm run check-${idx + 1}` }
    })
  )
  const view = emptyView('scmd16', { items: [prompt, ...commands, answer] })
  render(<Chat view={view} api={fakeApi()} />)
  await user.click(screen.getByRole('button', { name: 'Work details' }))
  const group = screen.getByRole('button', { name: 'Ran 16 commands' })
  await user.click(group)
  const entries = (group.closest('.activity-step') as HTMLElement).querySelectorAll('.cmd-entry')
  expect(entries).toHaveLength(16)
  expect(entries[15]).toHaveTextContent('npm run check-16')
})

test('post-turn wakeup items render under a wakeup divider with direct permission approval and preserve prior turn timer and changes', async () => {
  const api = fakeApi()
  const edit = tool('e1', {
    kind: 'edit',
    paths: ['src/a.ts'],
    diffs: [{ path: 'src/a.ts', oldText: 'old\n', newText: 'new\n' }]
  })
  const view = emptyView('swake', {
    running: false,
    items: [
      { ...prompt, durationMs: 12000 },
      edit,
      answer,
      { type: 'agent', id: 'w-a', text: 'Background tests are ready.', wakeup: true },
      {
        type: 'permission',
        id: 'wp-1',
        wakeup: true,
        params: {
          ...fx('permission-write.json'),
          sessionId: 'swake'
        }
      }
    ]
  })
  const { unmount } = render(<Chat view={view} api={api} />)
  const divider = screen.getByRole('separator')
  expect(divider).toHaveClass('wakeup-divider')
  expect(divider).toHaveTextContent('Background task wakeup')
  expect(screen.getByRole('button', { name: 'Worked for 12s' })).toBeVisible()
  expect(screen.getByRole('button', { name: /Changed 1 file/ })).toBeVisible()
  expect(screen.getByText('Background tests are ready.')).toBeVisible()
  expect(screen.getByTestId('permission-card')).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Allow once' }))
  expect(api.resolvePermission).toHaveBeenCalledWith('swake', 'wp-1', 'allow', false)
  unmount()

  render(
    <I18nProvider initial="zh">
      <Chat view={view} api={api} />
    </I18nProvider>
  )
  expect(screen.getByRole('separator')).toHaveTextContent('后台任务唤醒')
})
