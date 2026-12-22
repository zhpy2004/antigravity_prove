import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect } from 'react'
import { describe, expect, test, vi } from 'vitest'
import type { ActivityDetail, ActivityItem, ActivitySnapshot } from '../../src/shared/activity'
import type { HostBroadcast } from '../../src/shared/ipc-contract'
import { SessionRail } from '../../src/renderer/src/components/SessionRail'
import { Chat } from '../../src/renderer/src/components/Chat'
import { ToolRow } from '../../src/renderer/src/components/ToolRow'
import { ActivityPanel } from '../../src/renderer/src/components/ActivityPanel'
import { ActivityStepBody } from '../../src/renderer/src/components/ActivityStepBody'
import {
  resolveActivityItemId,
  useActivitySnapshot
} from '../../src/renderer/src/components/activity-state'
import { WorkspaceTools } from '../../src/renderer/src/components/WorkspaceTools'
import App from '../../src/renderer/src/App'
import { useDevDock } from '../../src/renderer/src/components/dev-dock'
import { FilePreviewContext } from '../../src/renderer/src/file-links'
import { I18nProvider } from '../../src/renderer/src/I18nProvider'
import { PluginProvider } from '../../src/renderer/src/plugins/PluginProvider'
import { ForkProvider } from '../../src/renderer/src/components/SessionForks'
import { fakeApi, turn1View } from './helpers'

const runningTask: ActivityItem = {
  kind: 'task',
  source: 'brain',
  id: 'brain:4',
  title: 'npm test -- git-service',
  command: 'npm test -- git-service',
  status: 'running',
  startedAt: Date.now() - 18_000,
  stepIndex: 4,
  taskId: 's1/task-4',
  hasDetail: true
}

const secondTask: ActivityItem = {
  kind: 'task',
  source: 'server',
  id: 'server:web',
  title: 'Web dev',
  subtitle: 'http://127.0.0.1:5173',
  status: 'running',
  startedAt: Date.now() - 9_000,
  hasDetail: true
}

function makeHostBus() {
  const listeners = new Set<(e: HostBroadcast) => void>()
  return {
    onHost: vi.fn((cb: (e: HostBroadcast) => void) => {
      listeners.add(cb)
      return () => {
        listeners.delete(cb)
      }
    }),
    emit: (e: HostBroadcast) => {
      for (const cb of listeners) cb(e)
    }
  }
}

function DockHarness({
  api,
  initialItemId,
  onClosed
}: {
  api: ReturnType<typeof fakeApi>
  initialItemId?: string
  onClosed?: () => void
}) {
  const view = turn1View()
  const dock = useDevDock(api, view.sessionId)
  const { open, layout } = dock
  useEffect(() => {
    open({ kind: 'activity', key: 'activity', resource: initialItemId })
  }, [open, initialItemId])
  useEffect(() => {
    if (layout.tabs.length === 0) onClosed?.()
  }, [layout.tabs.length, onClosed])
  if (!dock.active) return <div data-testid="rail-restored">rail</div>
  return (
    <WorkspaceTools dock={dock} view={view} onDiff={() => {}} onActivate={() => {}}>
      {null}
    </WorkspaceTools>
  )
}

describe('Unified right-rail ActivityCard', () => {
  test('is hidden completely when zero running items exist', async () => {
    const api = fakeApi()
    const { container } = render(<SessionRail view={turn1View()} api={api} />)
    await act(async () => {})
    const sections = Array.from(container.querySelectorAll('.rail > section')).map((s) =>
      s.getAttribute('aria-label')
    )
    expect(sections).toEqual(['Context', 'Changes', 'Files', 'Session'])
    expect(screen.queryByRole('region', { name: 'Activity' })).toBeNull()
  })

  test('renders ONE unified card below Context with running rows and NO per-item stop buttons', async () => {
    const api = fakeApi()
    const bus = makeHostBus()
    api.onHost.mockImplementation(bus.onHost)
    const snap: ActivitySnapshot = {
      sessionId: 's1',
      running: [runningTask, secondTask],
      completed: [],
      updatedAt: Date.now()
    }
    api.activityList.mockResolvedValue(snap)
    const onOpenActivity = vi.fn()

    const { container } = render(
      <SessionRail view={turn1View()} api={api} onOpenActivity={onOpenActivity} />
    )
    const card = await screen.findByRole('region', { name: 'Activity' })
    const sections = Array.from(container.querySelectorAll('.rail > section')).map((s) =>
      s.getAttribute('aria-label')
    )
    expect(sections).toEqual(['Context', 'Activity', 'Changes', 'Files', 'Session'])

    const countBtn = within(card).getByRole('button', { name: '2 running' })
    await userEvent.click(countBtn)
    expect(onOpenActivity).toHaveBeenCalledWith()

    const taskBtn = within(card).getByRole('button', { name: /npm test -- git-service/ })
    await userEvent.click(taskBtn)
    expect(onOpenActivity).toHaveBeenCalledWith('brain:4')

    expect(within(card).queryByRole('button', { name: /stop|cancel|停止|取消/i })).toBeNull()

    // Auto-hides when running count drops to 0 after activity broadcast.
    api.activityList.mockResolvedValue({
      sessionId: 's1',
      running: [],
      completed: [{ ...runningTask, status: 'completed', exitCode: 0 }],
      updatedAt: Date.now()
    })
    await act(async () => {
      bus.emit({ type: 'activity', sessionId: 's1' })
    })
    expect(screen.queryByRole('region', { name: 'Activity' })).toBeNull()
  })
})

describe('ActivityPanel unified inside WorkspaceTools tab bar', () => {
  test('keeps tablist visible across detail and overview, streams live log, navigates with <, switches tabs cleanly, and closes back to rail', async () => {
    const api = fakeApi()
    const bus = makeHostBus()
    api.onHost.mockImplementation(bus.onHost)
    const snap: ActivitySnapshot = {
      sessionId: 's1',
      running: [runningTask],
      completed: [],
      updatedAt: Date.now()
    }
    const detailRunning: ActivityDetail = {
      item: runningTask,
      log: 'RUN vitest\n  running test 1...\n',
      truncated: false
    }
    const detailDone: ActivityDetail = {
      item: { ...runningTask, status: 'completed', exitCode: 0, durationMs: 19_000 },
      log: 'RUN vitest\n  PASS (12 tests)\n',
      truncated: false
    }
    api.activityList.mockResolvedValue(snap)
    api.activityDetail.mockResolvedValue(detailRunning)
    const onClosed = vi.fn()

    const { unmount } = render(
      <I18nProvider initial="zh">
        <DockHarness api={api} initialItemId="brain:4" onClosed={onClosed} />
      </I18nProvider>
    )

    expect(api.activityWatch).toHaveBeenCalledWith('s1')
    const tablist = screen.getByRole('tablist', { name: '工具标签页' })
    expect(within(tablist).getByRole('tab', { name: '活动' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    expect(await screen.findByText(/running test 1/)).toBeInTheDocument()
    expect(screen.getByText(/运行中 ·/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /stop|cancel|停止|取消/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /加宽面板|恢复面板宽度|关闭面板/ })).toBeNull()
    // No internal filenames leaked in UI.
    expect(screen.queryByText(/task-4\.log|\.system_generated|brain:4/)).toBeNull()

    // Live update via host broadcast.
    api.activityDetail.mockResolvedValue(detailDone)
    await act(async () => {
      bus.emit({ type: 'activity', sessionId: 's1' })
    })
    expect(await screen.findByText(/PASS \(12 tests\)/)).toBeInTheDocument()
    expect(screen.getByText(/已完成 · 退出码 0 · 19 秒/)).toBeInTheDocument()

    // Back button returns to overview (hides slim detail header while keeping tablist visible).
    await userEvent.click(screen.getByRole('button', { name: '返回活动列表' }))
    expect(screen.queryByRole('button', { name: '返回活动列表' })).toBeNull()
    expect(screen.getByRole('tablist', { name: '工具标签页' })).toBeVisible()
    expect(await screen.findByText('运行中')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /npm test -- git-service/ })).toBeInTheDocument()

    // Opening another tab and switching back to Activity keeps the tab bar visible the entire time.
    await userEvent.click(screen.getByRole('button', { name: '新建标签页' }))
    await userEvent.click(screen.getByRole('menuitem', { name: '定时任务' }))
    expect(screen.getByRole('tab', { name: '定时任务' })).toHaveAttribute('aria-selected', 'true')
    await userEvent.click(screen.getByRole('tab', { name: '活动' }))
    expect(screen.getByRole('tab', { name: '活动' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tablist', { name: '工具标签页' })).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: '关闭 定时任务' }))

    // Closing the Activity tab restores the right rail when it was the last tab.
    await userEvent.click(screen.getByRole('button', { name: '关闭 活动' }))
    expect(await screen.findByTestId('rail-restored')).toBeInTheDocument()
    expect(onClosed).toHaveBeenCalled()

    unmount()
    expect(api.activityWatch).toHaveBeenCalledWith(null)
  })

  test('renders Claude-style minimal Subagent detail view with prompt clamp/toggle, borderless steps, live spinner, and idle reply', async () => {
    const api = fakeApi()
    const bus = makeHostBus()
    api.onHost.mockImplementation(bus.onHost)
    const longPrompt =
      'Audit SessionRail.tsx and WorkspaceTools.tsx for listener leaks and narrow-width behavior.\n' +
      'Verify that zero per-item stop buttons render anywhere inside the Activity rail card, overview, task detail, or subagent detail.\n' +
      'Confirm that native subagents never appear inside the left session sidebar and report concise findings without editing files.'
    const subRunning: ActivityItem = {
      kind: 'subagent',
      source: 'brain',
      id: 'subagent:f533640d-5055-4398-9894-a9538b930da2',
      title: 'Rail Auditor',
      role: 'Rail Auditor',
      subagentType: 'research',
      model: 'Gemini Flash Lite',
      stepCount: 3,
      status: 'running',
      startedAt: Date.now() - 12_000,
      hasDetail: true
    }
    const detailRunning: ActivityDetail = {
      item: subRunning,
      prompt: longPrompt,
      model: 'Gemini Flash Lite',
      steps: [
        {
          kind: 'group',
          label: 'Read 3 files, searched 2 times',
          counts: { read: 3, search: 2 },
          delta: '+14',
          details: ['SessionRail.tsx (L1–49)', 'WorkPanel.tsx', 'showingProgress']
        },
        {
          kind: 'text',
          text: 'Verified SessionRail auto-hide and listener cleanup.'
        }
      ]
    }
    const detailIdle: ActivityDetail = {
      item: { ...subRunning, status: 'idle', durationMs: 15_000 },
      prompt: longPrompt,
      model: 'Gemini Flash Lite',
      steps: detailRunning.steps,
      reply: 'Audit complete: no leaked listeners or stop controls found.'
    }
    api.activityList.mockResolvedValue({
      sessionId: 's1',
      running: [subRunning],
      completed: [],
      updatedAt: Date.now()
    })
    api.activityDetail.mockResolvedValue(detailRunning)

    const { container } = render(
      <I18nProvider initial="zh">
        <DockHarness api={api} initialItemId={subRunning.id} />
      </I18nProvider>
    )

    // Prompt starts clamped with Show more / 显示更多 toggle.
    const promptBox = await screen.findByText(/Audit SessionRail\.tsx/)
    expect(promptBox.closest('.sub-prompt')).toHaveClass('clamped')
    const toggleBtn = screen.getByRole('button', { name: '显示更多' })
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(toggleBtn)
    expect(promptBox.closest('.sub-prompt')).not.toHaveClass('clamped')
    const collapseBtn = screen.getByRole('button', { name: '收起' })
    expect(collapseBtn).toHaveAttribute('aria-expanded', 'true')
    await userEvent.click(collapseBtn)
    expect(promptBox.closest('.sub-prompt')).toHaveClass('clamped')

    // Quiet single-line model + elapsed row.
    expect(screen.getByText(/模型 Gemini Flash Lite ·/)).toBeInTheDocument()

    // Grouped summary disclosure expands borderless file details + inline prose directly on background.
    const groupBtn = screen.getByRole('button', { name: /已读取 3 个文件，搜索了 2 次/ })
    expect(groupBtn).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('SessionRail.tsx (L1–49)')).toBeNull()
    await userEvent.click(groupBtn)
    expect(groupBtn).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('SessionRail.tsx (L1–49)')).toBeInTheDocument()
    expect(
      screen.getByText('Verified SessionRail auto-hide and listener cleanup.')
    ).toBeInTheDocument()

    // Running state shows quiet live spinner line at bottom.
    expect(screen.getByText(/正在执行…/)).toBeInTheDocument()

    // Strictly no stop buttons, no numbered boxed protocol cards, no internal filenames.
    expect(screen.queryByRole('button', { name: /stop|cancel|停止|取消/i })).toBeNull()
    expect(container.textContent).not.toMatch(
      /PLANNER_RESPONSE|transcript\.jsonl|subagents\/|subagent:f533/
    )

    // Transitions to idle reply cleanly when broadcast arrives.
    api.activityList.mockResolvedValue({
      sessionId: 's1',
      running: [],
      completed: [detailIdle.item],
      updatedAt: Date.now()
    })
    api.activityDetail.mockResolvedValue(detailIdle)
    await act(async () => {
      bus.emit({ type: 'activity', sessionId: 's1' })
    })
    expect(await screen.findByText(/Audit complete: no leaked listeners/)).toBeInTheDocument()
    expect(screen.queryByText(/正在执行…/)).toBeNull()
    expect(screen.getByText('模型 Gemini Flash Lite · 15 秒')).toBeInTheDocument()
  })
})

describe('Chat live subagent visibility & shared snapshot', () => {
  test('keeps async invoke_subagent visible as a clickable live row after ACP completes and suppresses generic Working spinner', async () => {
    const api = fakeApi()
    const sub: ActivityItem = {
      kind: 'subagent',
      source: 'brain',
      id: 'subagent:f533640d-5055-4398-9894-a9538b930da2',
      title: 'Rail Auditor',
      role: 'Rail Auditor',
      subagentType: 'research',
      stepCount: 3,
      status: 'running',
      startedAt: Date.now() - 8_000,
      hasDetail: true
    }
    const base = turn1View()
    const view = {
      ...base,
      running: true,
      items: [
        { type: 'user' as const, id: 'u1', text: 'audit the rail' },
        {
          type: 'tool' as const,
          id: 'tc-invoke',
          name: 'invoke_subagent',
          kind: 'other' as const,
          title: 'Run invoke_subagent',
          status: 'completed' as const,
          paths: [],
          diffs: [],
          content: []
        }
      ]
    }
    const onOpenActivityItem = vi.fn()

    render(
      <I18nProvider initial="en">
        <PluginProvider api={api} plugins={[]} activeSession={() => null} openSettings={() => {}}>
          <ForkProvider
            api={api}
            view={view}
            rows={[]}
            select={() => {}}
            onOpen={() => {}}
            onCreated={() => {}}
          >
            <Chat
              view={view}
              api={api}
              runningSubagents={[sub]}
              onOpenActivityItem={onOpenActivityItem}
            />
          </ForkProvider>
        </PluginProvider>
      </I18nProvider>
    )

    const liveBtn = screen.getByRole('button', { name: /Rail Auditor/ })
    expect(liveBtn).toHaveClass('live-row')
    expect(within(liveBtn).getByText(/research · 3 steps/)).toBeInTheDocument()
    expect(within(liveBtn).getByText('8s')).toBeInTheDocument()
    expect(within(liveBtn).getByText('Details')).toBeInTheDocument()
    expect(screen.queryByLabelText('Working')).toBeNull()
    expect(screen.queryByRole('button', { name: /stop|cancel|停止|取消/i })).toBeNull()

    await userEvent.click(liveBtn)
    expect(onOpenActivityItem).toHaveBeenCalledWith(sub)
  })

  test('SessionRail uses provided shared activitySnapshot without duplicate activityList polling', async () => {
    const api = fakeApi()
    const sub: ActivityItem = {
      kind: 'subagent',
      source: 'brain',
      id: 'subagent:1',
      title: 'Rail Auditor',
      role: 'Rail Auditor',
      subagentType: 'research',
      stepCount: 2,
      status: 'running',
      startedAt: Date.now() - 5_000,
      hasDetail: true
    }
    const snap: ActivitySnapshot = {
      sessionId: 's1',
      running: [sub],
      completed: [],
      updatedAt: Date.now()
    }
    render(<SessionRail view={turn1View()} api={api} activitySnapshot={snap} />)
    const card = screen.getByRole('region', { name: 'Activity' })
    expect(within(card).getByText('Rail Auditor')).toBeInTheDocument()
    expect(within(card).getByText(/research · 2 steps/)).toBeInTheDocument()
    expect(api.activityList).not.toHaveBeenCalled()
  })
})

describe('Activity overview completed history & clearing', () => {
  test('renders flat Running + Completed sections, dismisses one item without opening detail, bulk clears to quiet empty line, and hides Running when empty', async () => {
    const api = fakeApi()
    const bus = makeHostBus()
    api.onHost.mockImplementation(bus.onHost)
    const doneTask: ActivityItem = {
      kind: 'task',
      source: 'brain',
      id: 'brain:9',
      title: 'npm test -- test/main/git-service.test.ts',
      status: 'completed',
      exitCode: 0,
      durationMs: 19_000,
      finishedAt: 5000,
      hasDetail: true
    }
    const idleSub: ActivityItem = {
      kind: 'subagent',
      source: 'brain',
      id: 'subagent:abc',
      title: 'Right Rail Auditor',
      role: 'Right Rail Auditor',
      subagentType: 'research',
      stepCount: 4,
      status: 'idle',
      durationMs: 15_000,
      finishedAt: 6000,
      hasDetail: true
    }
    let stateSnap: ActivitySnapshot = {
      sessionId: 's1',
      running: [runningTask],
      completed: [idleSub, doneTask],
      updatedAt: 10
    }
    api.activityList.mockImplementation(async () => stateSnap)
    api.activityClear.mockImplementation(async (_sid: string, itemId?: string) => {
      stateSnap = {
        ...stateSnap,
        completed: itemId ? stateSnap.completed.filter((x) => x.id !== itemId) : [],
        updatedAt: stateSnap.updatedAt + 1
      }
      bus.emit({ type: 'activity', sessionId: 's1' })
      return stateSnap
    })
    api.activityDetail.mockResolvedValue({
      item: doneTask,
      log: '34/34 passed\n'
    })

    const { container } = render(
      <I18nProvider initial="zh">
        <DockHarness api={api} />
      </I18nProvider>
    )

    const runningSec = await screen.findByRole('region', { name: '运行中' })
    const completedSec = screen.getByRole('region', { name: '已完成' })
    expect(
      within(runningSec).getByRole('button', { name: /npm test -- git-service/ })
    ).toBeVisible()
    expect(within(completedSec).getByText('Right Rail Auditor')).toBeVisible()
    expect(within(completedSec).getByText(/research · 空闲 · 4 步 · 15 秒/)).toBeVisible()
    expect(
      within(completedSec).getByText('npm test -- test/main/git-service.test.ts')
    ).toBeVisible()
    expect(within(completedSec).getByText(/退出码 0 · 19 秒/)).toBeVisible()

    // No stop buttons, no disclaimer boxes, no "cannot clear" text.
    expect(screen.queryByRole('button', { name: /stop|cancel|停止|取消/i })).toBeNull()
    expect(container.textContent).not.toMatch(/cannot clear|不可清理|disk|磁盘/i)

    // Dismissing a single completed item stops propagation (does NOT open detail).
    await userEvent.click(
      within(completedSec).getByRole('button', { name: '清理 Right Rail Auditor' })
    )
    expect(api.activityClear).toHaveBeenCalledWith('s1', 'subagent:abc')
    expect(api.activityDetail).not.toHaveBeenCalled()
    expect(within(completedSec).queryByText('Right Rail Auditor')).toBeNull()
    expect(
      within(completedSec).getByText('npm test -- test/main/git-service.test.ts')
    ).toBeVisible()

    // Clicking the completed row itself opens its detail view.
    await userEvent.click(
      within(completedSec).getByRole('button', {
        name: /^npm test -- test\/main\/git-service\.test\.ts/
      })
    )
    expect(await screen.findByText(/34\/34 passed/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '返回活动列表' }))

    // Bulk Clear removes all completed items and shows one quiet empty line.
    const completedAgain = await screen.findByRole('region', { name: '已完成' })
    await userEvent.click(within(completedAgain).getByRole('button', { name: '清理' }))
    expect(api.activityClear).toHaveBeenCalledWith('s1')
    expect(await within(completedAgain).findByText('暂无已完成记录')).toBeVisible()
    expect(within(completedAgain).queryByRole('button', { name: '清理' })).toBeNull()

    // Running section is hidden when running becomes empty.
    stateSnap = { sessionId: 's1', running: [], completed: [], updatedAt: 99 }
    await act(async () => {
      bus.emit({ type: 'activity', sessionId: 's1' })
    })
    expect(screen.queryByRole('region', { name: '运行中' })).toBeNull()
    expect(screen.getByRole('region', { name: '已完成' })).toBeVisible()
  })

  test('TitleBar Tools button shows running-only badge, toggles normal dock tabs without hijacking, and opens Activity inside the shared tab bar', async () => {
    const api = fakeApi()
    const bus = makeHostBus()
    api.onHost.mockImplementation(bus.onHost)
    const doneTask: ActivityItem = {
      kind: 'task',
      source: 'brain',
      id: 'brain:12',
      title: 'npm run lint',
      status: 'completed',
      exitCode: 0,
      durationMs: 4000,
      finishedAt: 2000,
      hasDetail: true
    }
    let snap: ActivitySnapshot = {
      sessionId: 's1',
      running: [runningTask, secondTask],
      completed: [doneTask],
      updatedAt: 1
    }
    api.listSessions.mockResolvedValue([
      { sessionId: 's1', title: 'Main Session', cwd: 'C:\\work\\proj', source: 'app' }
    ])
    api.loadSession.mockResolvedValue({ sessionId: 's1', configOptions: [] })
    api.activityList.mockImplementation(async () => snap)
    await api.updateSettings({ lang: 'zh' })

    render(<App api={api} />)
    await userEvent.click(await screen.findByText('Main Session'))

    const toolsBtn = await screen.findByRole('button', { name: '工具' })
    // Shows running.length (2) when running > 0.
    await waitFor(() => expect(toolsBtn.querySelector('.tb-badge')).toHaveTextContent('2'))

    // When running drops to 0, hides badge even when completed history exists.
    snap = { sessionId: 's1', running: [], completed: [doneTask], updatedAt: 2 }
    await act(async () => {
      bus.emit({ type: 'activity', sessionId: 's1' })
    })
    await waitFor(() => expect(toolsBtn.querySelector('.tb-badge')).toBeNull())

    // Clicking Tools toggles the normal WorkspaceTools tab bar (terminal), NOT hijacked to Activity.
    await userEvent.click(toolsBtn)
    expect(await screen.findByRole('tablist', { name: '工具标签页' })).toBeVisible()
    expect(screen.getByRole('tab', { name: /终端/ })).toHaveAttribute('aria-selected', 'true')

    // Opening Activity via New tab menu keeps the shared tab bar visible alongside existing tabs.
    await userEvent.click(screen.getByRole('button', { name: '新建标签页' }))
    await userEvent.click(screen.getByRole('menuitem', { name: '活动' }))
    expect(screen.getByRole('tab', { name: '活动' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tab', { name: /终端/ })).toBeVisible()
    expect(await screen.findByRole('region', { name: '已完成' })).toBeVisible()
    expect(screen.getByText('npm run lint')).toBeVisible()
  })

  test('expanded Turn Trail links completed command and subagent steps into right Activity detail (falling back to overview when unmatched)', async () => {
    const api = fakeApi()
    const bus = makeHostBus()
    api.onHost.mockImplementation(bus.onHost)
    const cmdItem: ActivityItem = {
      kind: 'task',
      source: 'brain',
      id: 'brain:7',
      toolCallId: 'tc-cmd-1',
      title: 'npm test -- git-service',
      command: 'npm test -- git-service',
      status: 'completed',
      exitCode: 0,
      durationMs: 12_000,
      finishedAt: 5000,
      hasDetail: true
    }
    const subItem: ActivityItem = {
      kind: 'subagent',
      source: 'brain',
      id: 'subagent:scout-1',
      title: 'Rail Scout',
      role: 'Rail Scout',
      subagentType: 'research',
      status: 'idle',
      stepCount: 2,
      durationMs: 8000,
      finishedAt: 6000,
      hasDetail: true
    }
    let eventCb: ((e: import('../../src/shared/types').ManagerEvent) => void) | undefined
    api.onEvent.mockImplementation((cb) => {
      eventCb = cb
      return () => {}
    })
    api.listSessions.mockResolvedValue([
      { sessionId: 's1', title: 'Trail Wiring', cwd: 'C:\\work\\proj', source: 'app' }
    ])
    api.loadSession.mockImplementation(async (id: string) => {
      eventCb?.({ sessionId: id, type: 'host', event: { kind: 'turn_start', text: 'check' } })
      eventCb?.({
        sessionId: id,
        type: 'update',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'tc-cmd-1',
          name: 'run_command',
          kind: 'execute',
          status: 'completed',
          title: 'Run tests',
          rawInput: { CommandLine: 'npm test -- git-service' },
          rawOutput: { exit_code: 0, output: 'ok' }
        }
      })
      eventCb?.({
        sessionId: id,
        type: 'update',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'tc-cmd-unmatched',
          name: 'run_command',
          kind: 'execute',
          status: 'completed',
          title: 'Quick echo',
          rawInput: { CommandLine: 'echo quick' },
          rawOutput: { exit_code: 0, output: 'quick' }
        }
      })
      eventCb?.({
        sessionId: id,
        type: 'update',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'tc-sub-1',
          name: 'invoke_subagent',
          kind: 'other',
          status: 'completed',
          title: 'Invoke Rail Scout',
          rawInput: { Role: 'Rail Scout', TypeName: 'research' }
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
        event: { kind: 'turn_end', durationMs: 14_000, result: { stopReason: 'end_turn' } }
      })
      return { sessionId: id, configOptions: [] }
    })
    api.activityList.mockResolvedValue({
      sessionId: 's1',
      running: [],
      completed: [subItem, cmdItem],
      updatedAt: 10
    })
    api.activityDetail.mockImplementation(async (_sid: string, itemId: string) => {
      if (itemId === 'brain:7') return { item: cmdItem, log: 'MATCHED_TASK_LOG\n' }
      if (itemId === 'subagent:scout-1') {
        return { item: subItem, prompt: 'Scout the rail', steps: [], reply: 'SCOUT_REPLY' }
      }
      return null
    })
    await api.updateSettings({ lang: 'zh' })

    render(<App api={api} />)
    await userEvent.click(await screen.findByText('Trail Wiring'))

    // Expand completed Turn Trail -> completed command group -> open matched task detail.
    await userEvent.click(await screen.findByRole('button', { name: '已工作 14 秒' }))
    await userEvent.click(screen.getByRole('button', { name: '运行了 2 条命令' }))
    const detailBtns = screen.getAllByRole('button', { name: '在右侧查看详情' })
    await userEvent.click(detailBtns[0])
    expect(await screen.findByText(/MATCHED_TASK_LOG/)).toBeInTheDocument()

    // Navigate back with < to overview.
    await userEvent.click(screen.getByRole('button', { name: '返回活动列表' }))
    expect(await screen.findByRole('region', { name: '已完成' })).toBeVisible()

    // Unmatched command falls back cleanly to Activity overview.
    await userEvent.click(detailBtns[1])
    expect(await screen.findByRole('region', { name: '已完成' })).toBeVisible()

    // Completed invoke_subagent step resolves directly to its subagent detail view.
    await userEvent.click(screen.getByRole('button', { name: 'Invoke Rail Scout' }))
    const subDetailBtn = screen
      .getByRole('button', { name: 'Invoke Rail Scout' })
      .closest('.activity-step')!
      .querySelector('button.inline-action') as HTMLElement
    await userEvent.click(subDetailBtn)
    expect(await screen.findByText(/SCOUT_REPLY/)).toBeInTheDocument()
  })

  test('Stage 3 renderer regressions: no cross-session stale detail flash, chevron inside row button, watch errors swallowed, exact match preferred, empty sessionId resets snapshot', async () => {
    const api = fakeApi()
    let resolveSecondDetail: ((d: ActivityDetail | null) => void) | undefined
    api.activityWatch.mockRejectedValue(new Error('watch fail'))
    api.activityList.mockImplementation(async (sid: string) => ({
      sessionId: sid,
      running: [],
      completed: [
        {
          kind: 'task',
          source: 'brain',
          id: 'brain:4',
          title: `Task ${sid}`,
          status: 'completed',
          exitCode: 0,
          finishedAt: 1000,
          hasDetail: true
        }
      ],
      updatedAt: 10
    }))
    api.activityDetail.mockImplementation((sid: string) => {
      if (sid === 's1') {
        return Promise.resolve({
          item: {
            kind: 'task',
            source: 'brain',
            id: 'brain:4',
            title: 'Task s1',
            status: 'completed',
            hasDetail: true
          },
          log: 'STALE_S1_LOG'
        })
      }
      return new Promise((resolve) => {
        resolveSecondDetail = resolve
      })
    })

    const { rerender, unmount } = render(
      <I18nProvider initial="en">
        <ActivityPanel
          sessionId="s1"
          api={api}
          selectedItemId="brain:4"
          onBack={() => {}}
          onSelect={() => {}}
        />
      </I18nProvider>
    )
    expect(await screen.findByText('STALE_S1_LOG')).toBeInTheDocument()

    // Switch session with identical itemId: stale s1 log must NOT flash while s2 is loading.
    rerender(
      <I18nProvider initial="en">
        <ActivityPanel
          sessionId="s2"
          api={api}
          selectedItemId="brain:4"
          onBack={() => {}}
          onSelect={() => {}}
        />
      </I18nProvider>
    )
    expect(screen.queryByText('STALE_S1_LOG')).toBeNull()
    await act(async () => {
      resolveSecondDetail?.({
        item: {
          kind: 'task',
          source: 'brain',
          id: 'brain:4',
          title: 'Task s2',
          status: 'completed',
          hasDetail: true
        },
        log: 'FRESH_S2_LOG'
      })
    })
    expect(await screen.findByText('FRESH_S2_LOG')).toBeInTheDocument()

    // Overview completed row puts trailing chevron INSIDE the clickable row button.
    const onSelect = vi.fn()
    rerender(
      <I18nProvider initial="en">
        <ActivityPanel
          sessionId="s2"
          api={api}
          selectedItemId={undefined}
          onBack={() => {}}
          onSelect={onSelect}
        />
      </I18nProvider>
    )
    const completedSec = await screen.findByRole('region', { name: 'Completed' })
    const rowBtn = within(completedSec).getByRole('button', { name: /^Task s2/ })
    const chev = rowBtn.querySelector('.act-row-chev')
    expect(chev).not.toBeNull()
    await userEvent.click(chev!)
    expect(onSelect).toHaveBeenCalledWith('brain:4')
    unmount()

    // resolveActivityItemId prefers exact normalized match over ambiguous partial substring.
    const exactSnap: ActivitySnapshot = {
      sessionId: 's1',
      running: [],
      completed: [
        {
          kind: 'subagent',
          source: 'brain',
          id: 'subagent:short',
          title: 'Scout',
          role: 'Scout',
          status: 'idle',
          hasDetail: true
        },
        {
          kind: 'subagent',
          source: 'brain',
          id: 'subagent:exact',
          title: 'Rail   Scout',
          role: 'Rail   Scout',
          status: 'idle',
          hasDetail: true
        }
      ],
      updatedAt: 1
    }
    expect(
      resolveActivityItemId(exactSnap, {
        type: 'tool',
        id: 'tc-x',
        name: 'invoke_subagent',
        kind: 'other',
        status: 'completed',
        title: 'Rail Scout',
        paths: [],
        diffs: []
      })
    ).toBe('subagent:exact')
    expect(
      resolveActivityItemId(exactSnap, {
        type: 'tool',
        id: 'tc-amb',
        name: 'invoke_subagent',
        kind: 'other',
        status: 'completed',
        title: 'Invoke Rail Scout Plus',
        paths: [],
        diffs: []
      })
    ).toBeUndefined()

    // useActivitySnapshot resets to empty when sessionId becomes ''.
    function SnapProbe({ sid }: { sid: string }) {
      const snap = useActivitySnapshot(api, sid)
      return <div data-testid="snap-probe">{`${snap.sessionId}:${snap.completed.length}`}</div>
    }
    const probe = render(<SnapProbe sid="s1" />)
    await waitFor(() => expect(probe.getByTestId('snap-probe')).toHaveTextContent('s1:1'))
    probe.rerender(<SnapProbe sid="" />)
    await waitFor(() => expect(probe.getByTestId('snap-probe')).toHaveTextContent(':0'))
  })

  test('Stage 3 live ToolRow hides raw JSON behind capped toggle, makes paths clickable, limits Details button to execute/subagent, and strips Command output prefix at index 0', async () => {
    const openPreview = vi.fn()
    const onOpenActivity = vi.fn()
    const huge = 'x'.repeat(70_000)
    render(
      <I18nProvider initial="en">
        <FilePreviewContext.Provider value={openPreview}>
          <ToolRow
            live
            onOpenActivity={onOpenActivity}
            item={{
              type: 'tool',
              id: 'r-live',
              name: 'read_file',
              kind: 'read',
              status: 'in_progress',
              title: 'Read foo.ts',
              paths: ['C:\\repo\\foo.ts'],
              diffs: [],
              rawInput: { Path: 'C:\\repo\\foo.ts', big: huge }
            }}
          />
          <ToolRow
            live
            onOpenActivity={onOpenActivity}
            item={{
              type: 'tool',
              id: 'c-live',
              name: 'run_command',
              kind: 'execute',
              status: 'in_progress',
              title: 'Run tests',
              paths: [],
              diffs: []
            }}
          />
          <ActivityStepBody
            calls={[
              {
                type: 'tool',
                id: 'c-done',
                name: 'run_command',
                kind: 'execute',
                status: 'completed',
                title: 'echo',
                paths: [],
                diffs: [],
                output: 'Command output:\nONLY_BODY\n'
              }
            ]}
          />
        </FilePreviewContext.Provider>
      </I18nProvider>
    )

    const rows = screen.getAllByTestId('tool-row')
    // Running read_file must NOT show Details button.
    expect(within(rows[0]).queryByRole('button', { name: /Details/ })).toBeNull()
    // Running run_command MUST show Details button.
    await userEvent.click(within(rows[1]).getByRole('button', { name: /Details/ }))
    expect(onOpenActivity).toHaveBeenCalledWith(expect.objectContaining({ id: 'c-live' }))

    // Expanding live read_file shows clickable path and hides raw JSON behind toggle.
    await userEvent.click(within(rows[0]).getByRole('button', { name: /Read foo\.ts/ }))
    expect(rows[0].querySelector('.raw-json')).toBeNull()
    const pathBtn = within(rows[0]).getByRole('button', { name: /^C:\\repo\\foo\.ts$/ })
    await userEvent.click(pathBtn)
    expect(openPreview).toHaveBeenCalledWith({ path: 'C:\\repo\\foo.ts', line: undefined }, pathBtn)

    await userEvent.click(within(rows[0]).getByRole('button', { name: 'View raw parameters' }))
    const rawPre = rows[0].querySelector('.raw-json')!
    expect(rawPre.textContent!.length).toBeLessThanOrEqual(64 * 1024 + 8)
    expect(rawPre.textContent!.endsWith('…')).toBe(true)

    // Command output:\n at index 0 is stripped.
    expect(screen.getByText('ONLY_BODY')).toBeVisible()
    expect(screen.queryByText(/Command output:/)).toBeNull()
  })

  test('Stage 3 App keeps running brain Background Tasks in Chat live zone and aligns EN More tools label', async () => {
    const api = fakeApi()
    let eventCb: ((e: import('../../src/shared/types').ManagerEvent) => void) | undefined
    api.onEvent.mockImplementation((cb) => {
      eventCb = cb
      return () => {}
    })
    api.listSessions.mockResolvedValue([
      { sessionId: 's1', title: 'BG Task Session', cwd: 'C:\\work\\proj', source: 'app' }
    ])
    api.loadSession.mockImplementation(async (id: string) => {
      eventCb?.({ sessionId: id, type: 'host', event: { kind: 'turn_start', text: 'run bg' } })
      eventCb?.({
        sessionId: id,
        type: 'update',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'bg-1',
          name: 'run_command',
          kind: 'execute',
          status: 'completed',
          title: 'Start bg test'
        }
      })
      return { sessionId: id, configOptions: [] }
    })
    api.activityList.mockResolvedValue({
      sessionId: 's1',
      running: [runningTask],
      completed: [],
      updatedAt: 10
    })
    await api.updateSettings({ lang: 'en' })

    render(<App api={api} />)
    await userEvent.click(await screen.findByText('BG Task Session'))

    const chatLog = await screen.findByRole('log')
    const liveRow = await within(chatLog).findByRole('button', { name: /npm test -- git-service/ })
    expect(liveRow).toHaveClass('live-row')
    expect(screen.queryByLabelText('Working')).toBeNull()
    expect(within(chatLog).queryByRole('button', { name: /stop|cancel/i })).toBeNull()

    await userEvent.click(liveRow)
    expect(await screen.findByRole('button', { name: 'Back to activity list' })).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Back to activity list' }))
    expect(screen.getByRole('tablist', { name: 'Tool tabs' })).toBeVisible()
    expect(screen.getByRole('tab', { name: 'Activity' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('button', { name: 'New tab' })).toBeVisible()
  })
})
