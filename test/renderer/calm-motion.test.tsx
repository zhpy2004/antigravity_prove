import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'
import App from '../../src/renderer/src/App'
import { Chat } from '../../src/renderer/src/components/Chat'
import { CollapsiblePanel } from '../../src/renderer/src/components/CollapsiblePanel'
import { Markdown } from '../../src/renderer/src/components/Markdown'
import { WorkspaceDesign } from '../../src/renderer/src/design/WorkspaceDesign'
import { estimateStats } from '../../src/shared/context-estimate'
import { emptyView } from '../../src/shared/transcript'
import { NARROW_RAIL_MAX } from '../../src/renderer/src/use-narrow'
import type { ManagerEvent, ToolItem, TranscriptItem } from '../../src/shared/types'
import { fakeApi } from './helpers'

function stubWidth(width: number): void {
  vi.stubGlobal('matchMedia', (query: string) => {
    const max = Number(/max-width:\s*([\d.]+)px/.exec(query)?.[1])
    return {
      matches: Number.isFinite(max) ? width <= max : false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {}
    }
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('default-collapsed right rail and title-bar context ring', () => {
  test('fresh wide-screen installs default the right rail collapsed without writing layout.rail', async () => {
    stubWidth(NARROW_RAIL_MAX + 240)
    const api = fakeApi()
    api.listSessions.mockResolvedValue([{ sessionId: 's1', title: 'Calm', cwd: 'C:\\w' }])
    api.loadSession.mockResolvedValue({ sessionId: 's1', configOptions: [] })
    render(<App api={api} />)

    await userEvent.click(await screen.findByRole('button', { name: 'Calm' }))
    expect(screen.queryByRole('complementary', { name: 'Session rail' })).toBeNull()
    expect(localStorage.getItem('layout.rail')).toBeNull()

    const bar = screen.getByRole('banner')
    await userEvent.click(within(bar).getByRole('button', { name: 'Show session rail' }))
    expect(screen.getByRole('complementary', { name: 'Session rail' })).toBeInTheDocument()
    expect(localStorage.getItem('layout.rail')).toBe('1')
  })

  test('title-bar context ring lazily computes breakdown, sends /compact, and closes on Escape or outside click', async () => {
    stubWidth(NARROW_RAIL_MAX + 240)
    const api = fakeApi()
    let emit: ((e: ManagerEvent) => void) | undefined
    api.onEvent.mockImplementation((cb) => {
      emit = cb
      return () => {}
    })
    api.listSessions.mockResolvedValue([{ sessionId: 's1', title: 'Ring', cwd: 'C:\\w' }])
    api.loadSession.mockResolvedValue({ sessionId: 's1', configOptions: [] })
    render(<App api={api} />)

    await userEvent.click(await screen.findByRole('button', { name: 'Ring' }))
    const beforeScans = estimateStats.itemScans
    const bar = screen.getByRole('banner')
    const ring = within(bar).getByRole('button', { name: /^Context/ })
    expect(ring).toHaveAttribute('aria-expanded', 'false')
    expect(ring).toHaveTextContent('—')
    expect(estimateStats.itemScans).toBe(beforeScans)

    // Push a real usage update and transcript text
    act(() => {
      emit?.({
        sessionId: 's1',
        type: 'update',
        update: { sessionUpdate: 'usage_update', used: 420, size: 1000 }
      })
      emit?.({
        sessionId: 's1',
        type: 'host',
        event: { kind: 'turn_start', text: 'hello world' }
      })
    })
    expect(await within(bar).findByRole('button', { name: 'Context · 42%' })).toHaveTextContent(
      '42%'
    )
    expect(estimateStats.itemScans).toBe(beforeScans)

    // Opening computes breakdown and exposes /compact
    await userEvent.click(ring)
    const pop = await screen.findByRole('dialog', { name: 'Context' })
    expect(estimateStats.itemScans).toBeGreaterThan(beforeScans)
    expect(within(pop).getByText('420 / 1K tokens')).toBeInTheDocument()

    // Escape closes and restores focus to trigger
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: 'Context' })).toBeNull()
    expect(ring).toHaveFocus()

    // Outside click closes
    await userEvent.click(ring)
    expect(await screen.findByRole('dialog', { name: 'Context' })).toBeInTheDocument()
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('dialog', { name: 'Context' })).toBeNull()

    // /compact sends command and closes popover
    await userEvent.click(ring)
    await userEvent.click(
      within(await screen.findByRole('dialog', { name: 'Context' })).getByRole('button', {
        name: '/compact'
      })
    )
    expect(api.send).toHaveBeenCalledWith('s1', '/compact')
    expect(screen.queryByRole('dialog', { name: 'Context' })).toBeNull()
  })
})

function makeTool(id: string, overrides: Partial<ToolItem> = {}): ToolItem {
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

describe('quiet Turn Trail steps, shimmer active work, and reply metadata', () => {
  test('both live streaming and completed Turn Trail rows omit trailing checkmarks and rotate chevrons', async () => {
    const user = userEvent.setup()
    const liveItems: TranscriptItem[] = [
      { type: 'user', id: 'u1', text: 'Check repo', durationMs: 65000 },
      makeTool('one'),
      makeTool('live-cmd', {
        kind: 'execute',
        title: 'Run checks',
        paths: [],
        status: 'in_progress'
      })
    ]
    const liveView = emptyView('s1', { running: true, items: liveItems })
    const { rerender, container } = render(<Chat view={liveView} api={fakeApi()} />)

    // Live completed tool step inside live trail has no trailing check icon.
    const liveCompletedRow = screen.getByRole('button', { name: /one\.ts/ }).closest('.tool-row')
    expect(liveCompletedRow?.querySelector('.tool-state')).toBeNull()
    // Active in-progress tool summary shimmers.
    const liveCmdRow = screen.getByRole('button', { name: /Run checks/ })
    expect(liveCmdRow.querySelector('.tool-summary')).toHaveClass('shimmer-text')

    // Completed turn folds into summary with rotating chevron and omits trailing checks inside.
    const doneItems: TranscriptItem[] = [
      { type: 'user', id: 'u1', text: 'Check repo', durationMs: 65000 },
      makeTool('one'),
      makeTool('done-cmd', {
        kind: 'execute',
        title: 'Run checks',
        paths: [],
        status: 'completed'
      }),
      { type: 'agent', id: 'a1', text: 'All green.' }
    ]
    rerender(<Chat view={emptyView('s1', { running: false, items: doneItems })} api={fakeApi()} />)
    const trigger = screen.getByRole('button', { name: 'Worked for 1m 5s' })
    expect(trigger.querySelector('.disc-chev')).toBeInTheDocument()
    expect(container.querySelector('.msg.agent.turn-answer .reply-meta')).toHaveTextContent('1m 5s')

    await user.click(trigger)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    const foldedCompletedRow = screen.getByRole('button', { name: /one\.ts/ }).closest('.tool-row')
    expect(foldedCompletedRow?.querySelector('.tool-state')).toBeNull()
    expect(container.querySelectorAll('.activity-trail .tool-row .tool-state')).toHaveLength(0)
  })

  test('active Working indicator uses shimmer-text and plain completed replies show reply-meta only when durationMs exists', () => {
    const { rerender, container } = render(
      <Chat
        view={emptyView('s1', {
          running: true,
          items: [{ type: 'user', id: 'u1', text: 'Think' }]
        })}
        api={fakeApi()}
      />
    )
    expect(screen.getByLabelText('Working')).toHaveClass('shimmer-text')

    rerender(
      <Chat
        view={emptyView('s1', {
          running: false,
          items: [
            { type: 'user', id: 'u1', text: 'Quick', durationMs: 4200 },
            { type: 'agent', id: 'a1', text: 'Done.' }
          ]
        })}
        api={fakeApi()}
      />
    )
    expect(container.querySelector('.msg.agent.turn-answer .reply-meta')).toHaveTextContent('4s')

    rerender(
      <Chat
        view={emptyView('s1', {
          running: false,
          items: [
            { type: 'user', id: 'u1', text: 'No timer' },
            { type: 'agent', id: 'a1', text: 'Done.' }
          ]
        })}
        api={fakeApi()}
      />
    )
    expect(container.querySelector('.reply-meta')).toBeNull()
  })
})

describe('interruptible disclosure height morphing and streaming block fade', () => {
  test('CollapsiblePanel reverses cleanly mid-animation and unmounts once collapsed', () => {
    stubWidth(1280)
    let now = 0
    let nextId = 1
    const frames = new Map<number, FrameRequestCallback>()
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      const id = nextId++
      frames.set(id, cb)
      return id
    })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      frames.delete(id)
    })
    const scrollSpy = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(120)
    const flush = (t: number): void => {
      now = t
      const batch = [...frames.entries()]
      frames.clear()
      act(() => {
        for (const [, cb] of batch) cb(t)
      })
    }
    try {
      const { rerender, container } = render(
        <CollapsiblePanel open={false}>
          <div className="panel-inner-content">Details</div>
        </CollapsiblePanel>
      )
      expect(screen.queryByText('Details')).toBeNull()

      // Open: starts from 0px toward 120px over 200ms
      rerender(
        <CollapsiblePanel open>
          <div className="panel-inner-content">Details</div>
        </CollapsiblePanel>
      )
      expect(screen.getByText('Details')).toBeInTheDocument()
      const panel = container.querySelector('.collapse-panel') as HTMLElement
      flush(100)
      const midHeight = parseFloat(panel.style.height)
      expect(midHeight).toBeGreaterThan(0)
      expect(midHeight).toBeLessThan(120)

      // Interrupt mid-flight and reverse to closed: must start from midHeight, not 120px
      rerender(
        <CollapsiblePanel open={false}>
          <div className="panel-inner-content">Details</div>
        </CollapsiblePanel>
      )
      flush(150)
      const reversedHeight = parseFloat(panel.style.height)
      expect(reversedHeight).toBeLessThan(midHeight)
      expect(reversedHeight).toBeGreaterThan(0)
      expect(screen.getByText('Details')).toBeInTheDocument()

      // Finish closing morph -> unmounts cleanly
      flush(350)
      expect(screen.queryByText('Details')).toBeNull()
    } finally {
      scrollSpy.mockRestore()
      vi.restoreAllMocks()
    }
  })

  test('CollapsiblePanel snaps immediately under prefers-reduced-motion or data-motion="off"', () => {
    const raf = vi.fn(() => 1)
    vi.stubGlobal('requestAnimationFrame', raf)
    const scrollSpy = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(120)
    try {
      // data-motion="off"
      document.documentElement.dataset.motion = 'off'
      const { rerender } = render(
        <CollapsiblePanel open>
          <div>Hidden</div>
        </CollapsiblePanel>
      )
      rerender(
        <CollapsiblePanel open={false}>
          <div>Hidden</div>
        </CollapsiblePanel>
      )
      expect(screen.queryByText('Hidden')).toBeNull()
      expect(raf).not.toHaveBeenCalled()

      // prefers-reduced-motion: reduce
      delete document.documentElement.dataset.motion
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: query.includes('prefers-reduced-motion: reduce'),
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {}
      }))
      rerender(
        <CollapsiblePanel open>
          <div>Hidden</div>
        </CollapsiblePanel>
      )
      rerender(
        <CollapsiblePanel open={false}>
          <div>Hidden</div>
        </CollapsiblePanel>
      )
      expect(screen.queryByText('Hidden')).toBeNull()
      expect(raf).not.toHaveBeenCalled()
    } finally {
      delete document.documentElement.dataset.motion
      scrollSpy.mockRestore()
    }
  })

  test('streaming Markdown blocks apply stream-fade only while live without animating historical messages', () => {
    const { container, rerender } = render(<Markdown text={'First paragraph.\n\nTail'} live />)
    const liveFades = container.querySelectorAll('.stream-fade')
    expect(liveFades.length).toBeGreaterThan(0)

    rerender(<Markdown text={'First paragraph.\n\nTail'} live={false} />)
    expect(container.querySelectorAll('.stream-fade')).toHaveLength(0)
  })
})

describe('calm glass/blur cleanup and motion CSS contract', () => {
  const stylesCss = readFileSync(resolve('src/renderer/src/styles.css'), 'utf8')
  const materialCss = readFileSync(resolve('src/renderer/src/design/material.css'), 'utf8')
  const motionCss = readFileSync(resolve('src/renderer/src/design/motion.css'), 'utf8')

  test('WorkspaceDesign renders no #glass-rim SVG displacement filter and material.css drops url(#glass-rim)', () => {
    vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), { matches: false }))
    render(
      <WorkspaceDesign>
        <div>workspace</div>
      </WorkspaceDesign>
    )
    expect(document.querySelector('#glass-rim')).toBeNull()
    expect(document.querySelector('.glass-filters')).toBeNull()
    expect(materialCss).not.toContain('glass-rim')
  })

  test('styles.css trims stacked backdrop-filter blur from permanent and nested panels while keeping --blur token', () => {
    expect(stylesCss).toContain('--blur: 14px;')
    for (const sel of [
      '.sidebar',
      '.card',
      '.plan-box',
      '.usage-overview',
      '.rail',
      '.quota-group',
      '.file-preview',
      '.diff-pane',
      '.plugin-card'
    ]) {
      const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const block = stylesCss.match(new RegExp(`(?:^|\\})\\s*${esc}\\s*\\{([^}]*)\\}`, 'm'))?.[1]
      expect(block, sel).toBeDefined()
      expect(block, sel).not.toMatch(/backdrop-filter\s*:/)
    }
    expect(stylesCss).toContain('.ctx-ring-btn')
    expect(stylesCss).toContain('.ctx-ring-pop')
    expect(stylesCss).toContain('.reply-meta')
  })

  test('motion.css removes repetitive entrance animations and handles data-motion="off" and prefers-reduced-motion', () => {
    expect(motionCss).not.toContain('motion-row')
    expect(motionCss).not.toContain('motion-fade')
    expect(motionCss).not.toContain('motion-slide')
    expect(motionCss).toContain('.shimmer-text')
    expect(motionCss).toContain('.stream-fade')
    expect(motionCss).toContain('.disc-chev')
    expect(motionCss).toContain("html[data-motion='off']")
    expect(motionCss).toContain('@media (prefers-reduced-motion: reduce)')
  })
})
