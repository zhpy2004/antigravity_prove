import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, test, vi } from 'vitest'
import type { ActivityDetail, ActivityItem, ActivitySnapshot } from '../../src/shared/activity'
import type { HostBroadcast } from '../../src/shared/ipc-contract'
import { SessionRail } from '../../src/renderer/src/components/SessionRail'
import { WorkspaceTools } from '../../src/renderer/src/components/WorkspaceTools'
import { useDevDock } from '../../src/renderer/src/components/dev-dock'
import { I18nProvider } from '../../src/renderer/src/I18nProvider'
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
})
