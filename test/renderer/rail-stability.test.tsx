import { readFileSync } from 'fs'
import { resolve } from 'path'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'
import App from '../../src/renderer/src/App'
import { readRailCardStates } from '../../src/renderer/src/components/rail-state'
import { SessionRail } from '../../src/renderer/src/components/SessionRail'
import type { ActivityItem, ActivitySnapshot } from '../../src/shared/activity'
import { fakeApi, turn1View } from './helpers'

const stylesCss = readFileSync(resolve(process.cwd(), 'src/renderer/src/styles.css'), 'utf8')
const RAIL_CARDS_KEY = 'layout.rail.cards'
const STATIC_CARDS = ['Context', 'Changes', 'Files', 'Session'] as const
const EMPTY_ACTIVITY: ActivitySnapshot = {
  sessionId: 's1',
  running: [],
  completed: [],
  updatedAt: 0
}

const runningTask: ActivityItem = {
  kind: 'task',
  source: 'brain',
  id: 'brain:1',
  title: 'npm test',
  status: 'running',
  startedAt: Date.now() - 5_000,
  hasDetail: true
}

function ruleBody(css: string, selector: string): string | undefined {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return css.match(new RegExp(`(?:^|\\})\\s*${esc}\\s*\\{([^}]*)\\}`, 'm'))?.[1]
}

function cardToggle(cardName: (typeof STATIC_CARDS)[number]): HTMLElement {
  return within(screen.getByRole('region', { name: cardName })).getByRole('button', {
    name: new RegExp(`^${cardName}`)
  })
}

describe('right session rail CSS stability', () => {
  test('.rail reserves a permanent scrollbar gutter with balanced inline padding', () => {
    const rail = ruleBody(stylesCss, '.rail')
    expect(rail).toBeDefined()
    expect(rail).toMatch(/scrollbar-gutter:\s*stable\b/)
    expect(rail).toMatch(/overflow-y:\s*auto\b/)
    const scrollbar = ruleBody(stylesCss, '::-webkit-scrollbar')
    const widthMatch = scrollbar?.match(/width:\s*(\d+)px\b/)
    expect(widthMatch).toBeTruthy()
    expect(Number(widthMatch![1])).toBe(10)
    expect(rail).toMatch(/padding:\s*12px 2px 12px 12px\b/)
  })
})

describe('right session rail default-collapsed persisted cards', () => {
  test('fresh state renders all 4 static cards collapsed with bodies hidden', async () => {
    render(<SessionRail view={turn1View()} api={fakeApi()} activitySnapshot={EMPTY_ACTIVITY} />)
    for (const name of STATIC_CARDS) {
      expect(cardToggle(name)).toHaveAttribute('aria-expanded', 'false')
      expect(screen.getByRole('region', { name }).querySelector('.rail-card-body')).toBeNull()
    }
    expect(screen.queryByRole('region', { name: 'Activity' })).toBeNull()
  })

  test('expanding specific cards persists across unmount/remount, session switch, and restart', async () => {
    const api = fakeApi()
    const user = userEvent.setup()
    const first = render(
      <SessionRail view={turn1View()} api={api} activitySnapshot={EMPTY_ACTIVITY} />
    )

    await user.click(cardToggle('Context'))
    await user.click(cardToggle('Files'))
    expect(cardToggle('Context')).toHaveAttribute('aria-expanded', 'true')
    expect(cardToggle('Changes')).toHaveAttribute('aria-expanded', 'false')
    expect(cardToggle('Files')).toHaveAttribute('aria-expanded', 'true')
    expect(cardToggle('Session')).toHaveAttribute('aria-expanded', 'false')
    expect(JSON.parse(localStorage.getItem(RAIL_CARDS_KEY) ?? '{}')).toEqual({
      context: true,
      changes: false,
      files: true,
      session: false
    })

    // Switching sessions keeps the global choice.
    first.rerender(
      <SessionRail
        view={{ ...turn1View(), sessionId: 's2' }}
        api={api}
        activitySnapshot={EMPTY_ACTIVITY}
      />
    )
    expect(cardToggle('Context')).toHaveAttribute('aria-expanded', 'true')
    expect(cardToggle('Changes')).toHaveAttribute('aria-expanded', 'false')
    expect(cardToggle('Files')).toHaveAttribute('aria-expanded', 'true')
    expect(cardToggle('Session')).toHaveAttribute('aria-expanded', 'false')

    // Unmount and remount (simulating WorkspaceTools / Settings / restart).
    first.unmount()
    render(
      <SessionRail
        view={{ ...turn1View(), sessionId: 's3' }}
        api={fakeApi()}
        activitySnapshot={EMPTY_ACTIVITY}
      />
    )
    expect(cardToggle('Context')).toHaveAttribute('aria-expanded', 'true')
    expect(cardToggle('Changes')).toHaveAttribute('aria-expanded', 'false')
    expect(cardToggle('Files')).toHaveAttribute('aria-expanded', 'true')
    expect(cardToggle('Session')).toHaveAttribute('aria-expanded', 'false')

    // Collapsing a previously expanded card persists too.
    await user.click(cardToggle('Context'))
    expect(JSON.parse(localStorage.getItem(RAIL_CARDS_KEY) ?? '{}')).toEqual({
      context: false,
      changes: false,
      files: true,
      session: false
    })
  })

  test('card state persists across Settings and WorkspaceTools transitions in App', async () => {
    const api = fakeApi()
    const user = userEvent.setup()
    api.listSessions.mockResolvedValue([{ sessionId: 's1', title: 'Rail Check', cwd: 'C:\\w' }])
    api.loadSession.mockResolvedValue({ sessionId: 's1', configOptions: [] })
    render(<App api={api} />)

    await user.click(await screen.findByRole('button', { name: 'Rail Check' }))
    await user.click(screen.getByRole('button', { name: 'Show session rail' }))
    await user.click(cardToggle('Session'))
    expect(cardToggle('Session')).toHaveAttribute('aria-expanded', 'true')

    // Visit Settings and return to the session.
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    expect(screen.queryByRole('region', { name: 'Session' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(cardToggle('Session')).toHaveAttribute('aria-expanded', 'true')
    expect(cardToggle('Context')).toHaveAttribute('aria-expanded', 'false')

    // Open and close WorkspaceTools (Diff tab).
    await user.keyboard('{Control>}{Shift>}d{/Shift}{/Control}')
    expect(screen.queryByRole('region', { name: 'Session' })).toBeNull()
    await user.keyboard('{Control>}{Shift>}d{/Shift}{/Control}')
    expect(cardToggle('Session')).toHaveAttribute('aria-expanded', 'true')
    expect(cardToggle('Files')).toHaveAttribute('aria-expanded', 'false')
  })

  test.each([
    ['invalid JSON', '{not-json'],
    ['array', '[true, true, true, true]'],
    ['null', 'null'],
    ['string', '"context"'],
    ['number', '42'],
    ['non-boolean values', '{"context":1,"changes":"true","files":null,"session":{}}'],
    ['proto payload only', '{"__proto__":{"context":true,"files":true},"extra":true}']
  ])('falls back safely to all collapsed for corrupt storage (%s)', (_label, raw) => {
    localStorage.setItem(RAIL_CARDS_KEY, raw)
    render(<SessionRail view={turn1View()} api={fakeApi()} activitySnapshot={EMPTY_ACTIVITY} />)
    for (const name of STATIC_CARDS) {
      expect(cardToggle(name)).toHaveAttribute('aria-expanded', 'false')
    }
  })

  test('ignores inherited prototype keys and keeps only whitelisted boolean own keys', () => {
    const proto = Object.prototype as Record<string, unknown>
    proto.context = true
    try {
      localStorage.setItem(RAIL_CARDS_KEY, '{"changes":true,"files":"yes","unknown":true}')
      expect(readRailCardStates()).toEqual({
        context: false,
        changes: true,
        files: false,
        session: false
      })
    } finally {
      delete proto.context
    }
  })

  test('unavailable localStorage never throws on read or toggle', async () => {
    const getSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage blocked')
    })
    const setSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage blocked')
    })
    try {
      render(<SessionRail view={turn1View()} api={fakeApi()} activitySnapshot={EMPTY_ACTIVITY} />)
      expect(cardToggle('Context')).toHaveAttribute('aria-expanded', 'false')
      await userEvent.click(cardToggle('Context'))
      expect(cardToggle('Context')).toHaveAttribute('aria-expanded', 'true')
    } finally {
      getSpy.mockRestore()
      setSpy.mockRestore()
    }
  })

  test('ActivityCard remains expanded automatically when items run while static cards stay collapsed', () => {
    const snap: ActivitySnapshot = {
      sessionId: 's1',
      running: [runningTask],
      completed: [],
      updatedAt: Date.now()
    }
    const { rerender } = render(
      <SessionRail view={turn1View()} api={fakeApi()} activitySnapshot={snap} />
    )
    for (const name of STATIC_CARDS) {
      expect(cardToggle(name)).toHaveAttribute('aria-expanded', 'false')
    }
    const activity = screen.getByRole('region', { name: 'Activity' })
    expect(within(activity).getByText('npm test')).toBeVisible()
    expect(within(activity).getByRole('button', { name: '1 running' })).toBeVisible()

    rerender(
      <SessionRail view={turn1View()} api={fakeApi()} activitySnapshot={{ ...snap, running: [] }} />
    )
    expect(screen.queryByRole('region', { name: 'Activity' })).toBeNull()
  })
})
