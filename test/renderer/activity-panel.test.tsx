import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, test, vi } from 'vitest'
import type { ActivityDetail, ActivityItem, ActivitySnapshot } from '../../src/shared/activity'
import type { HostBroadcast } from '../../src/shared/ipc-contract'
import { SessionRail } from '../../src/renderer/src/components/SessionRail'
import { Chat } from '../../src/renderer/src/components/Chat'
import { WorkspaceTools } from '../../src/renderer/src/components/WorkspaceTools'
import { useDevDock } from '../../src/renderer/src/components/dev-dock'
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
  const [seeded, setSeeded] = useState(false)
  if (!seeded) {
    setSeeded(true)
    dock.open({ kind: 'activity', key: 'activity', resource: initialItemId })
  }
  if (!dock.active) return <div data-testid="rail-restored">rail</div>
  return (
    <WorkspaceTools
      dock={dock}
      view={view}
      onDiff={() => {}}
      onActivate={() => {}}
      onCloseActivity={() => {
        dock.close('activity')
        dock.patch({ hidden: true })
        onClosed?.()
      }}
    >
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

describe('Claude-style minimal ActivityPanel in WorkspaceTools', () => {
  test('renders no multi-tab strip, watches on demand, streams live log, and navigates with < / ⤢ / ×', async () => {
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
    expect(screen.queryByRole('tablist')).toBeNull()
    expect(await screen.findByText(/running test 1/)).toBeInTheDocument()
    expect(screen.getByText(/运行中 ·/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /stop|cancel|停止|取消/i })).toBeNull()
    // No internal filenames leaked in UI.
    expect(screen.queryByText(/task-4\.log|\.system_generated|brain:4/)).toBeNull()

    // Live update via host broadcast.
    api.activityDetail.mockResolvedValue(detailDone)
    await act(async () => {
      bus.emit({ type: 'activity', sessionId: 's1' })
    })
    expect(await screen.findByText(/PASS \(12 tests\)/)).toBeInTheDocument()
    expect(screen.getByText(/已完成 · 退出码 0 · 19 秒/)).toBeInTheDocument()

    // Widen toggle switches width between 360px and 480px.
    const dockEl = screen.getByRole('complementary', { name: '活动' })
    expect(dockEl).toHaveStyle({ width: '360px' })
    await userEvent.click(screen.getByRole('button', { name: '加宽面板' }))
    expect(dockEl).toHaveStyle({ width: '480px' })
    await userEvent.click(screen.getByRole('button', { name: '恢复面板宽度' }))
    expect(dockEl).toHaveStyle({ width: '360px' })

    // Back button returns to overview (and hides back button on overview).
    await userEvent.click(screen.getByRole('button', { name: '返回活动列表' }))
    expect(screen.queryByRole('button', { name: '返回活动列表' })).toBeNull()
    expect(await screen.findByText('运行中')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /npm test -- git-service/ })).toBeInTheDocument()

    // Close button returns to right rail.
    await userEvent.click(screen.getByRole('button', { name: '关闭面板' }))
    expect(onClosed).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('rail-restored')).toBeInTheDocument()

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
