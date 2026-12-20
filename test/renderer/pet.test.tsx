import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Composer } from '../../src/renderer/src/components/Composer'
import { Pet } from '../../src/renderer/src/components/Pet'
import { Welcome } from '../../src/renderer/src/components/Welcome'
import {
  PET_COATS,
  PET_FRAMES,
  PET_SYMBOLS,
  hasPending,
  lastTurnOutcome,
  petMood,
  petPixels,
  type PetMood
} from '../../src/renderer/src/pet'
import { GeneralSection } from '../../src/renderer/src/settings/GeneralSection'
import { applyHostEvent } from '../../src/shared/transcript'
import type { TranscriptItem } from '../../src/shared/types'
import { fakeApi, turn1View } from './helpers'
import { DEFAULT_SETTINGS } from '../../src/shared/app-settings'

const user = (id = 'u'): TranscriptItem => ({ type: 'user', id, text: 'hi' })
const notice = (text: string): TranscriptItem => ({ type: 'notice', id: `n-${text}`, text })

describe('lastTurnOutcome', () => {
  test.each([
    [[], null],
    [[user()], 'ok'],
    [[user(), notice('Error: boom')], 'error'],
    [[user(), notice('Interrupted')], 'interrupted'],
    // a failed turn followed by a normal one: only the newest user message counts
    [[user('a'), notice('Error: boom'), user('b')], 'ok']
  ] as [TranscriptItem[], string | null][])('%j → %s', (items, out) => {
    expect(lastTurnOutcome(items)).toBe(out)
  })
})

describe('hasPending', () => {
  const perm = (resolution?: 'allowed'): TranscriptItem => ({
    type: 'permission',
    id: 'p',
    params: {} as never,
    resolution
  })
  const ask = (answers?: 'cancelled', deferred = false): TranscriptItem => ({
    type: 'ask',
    id: 'a',
    questions: [],
    answers,
    deferred
  })
  test('open approvals and questions (also deferred) wait for the user', () => {
    expect(hasPending([perm()])).toBe(true)
    expect(hasPending([ask()])).toBe(true)
    expect(hasPending([ask(undefined, true)])).toBe(true)
  })
  test('answered ones do not', () => {
    expect(hasPending([perm('allowed'), ask('cancelled'), user()])).toBe(false)
  })
})

describe('petMood priority', () => {
  const base = {
    running: false,
    pending: false,
    outcome: 'ok' as const,
    quotaEmpty: false,
    endedAt: 1000,
    now: 1000
  }
  test.each([
    [{ pending: true, running: true }, 'wait'],
    [{ running: true }, 'work'],
    [{ outcome: 'error' as const }, 'error'],
    [{ quotaEmpty: true }, 'error'],
    [{ now: 1000 + 3999 }, 'done'],
    [{ now: 1000 + 4000 }, 'idle'],
    [{ outcome: 'interrupted' as const }, 'idle'],
    [{ endedAt: null }, 'idle']
  ] as [Partial<typeof base>, PetMood][])('%j → %s', (patch, mood) => {
    expect(petMood({ ...base, ...patch })).toBe(mood)
  })
})

test('every frame is 10 rows of 12 known symbols, and the moods differ', () => {
  for (const [mood, rows] of Object.entries(PET_FRAMES)) {
    expect(rows, mood).toHaveLength(10)
    for (const row of rows) {
      expect(row).toHaveLength(12)
      expect(
        row
          .replace(/[.]/g, '')
          .split('')
          .every((c) => PET_SYMBOLS.includes(c))
      ).toBe(true)
    }
  }
  const joined = Object.values(PET_FRAMES).map((r) => r.join('/'))
  expect(new Set(joined).size).toBe(joined.length)
  expect(petPixels('idle').some((p) => p.tail)).toBe(true)
})

describe('<Pet>', () => {
  test('is decorative, shows a bubble except when idle', () => {
    const { container, rerender } = render(<Pet mood="idle" coat="purple" />)
    expect(container.firstChild).toHaveAttribute('aria-hidden', 'true')
    expect(container.querySelector('.pet-bubble')).toBeNull()
    rerender(<Pet mood="wait" coat="black" />)
    expect(container.querySelector('.pet-bubble')).toHaveTextContent('Waiting for you')
    expect(container.firstChild).toHaveClass('pet-black')
  })
})

describe('in the composer', () => {
  afterEach(() => vi.useRealTimers())
  test('follows the switch', () => {
    const { container, rerender } = render(
      <Composer
        view={turn1View()}
        sessionId="s1"
        api={fakeApi()}
        queue={[]}
        pet={{ enabled: true, coat: 'purple' }}
      />
    )
    expect(container.querySelector('.pet')).not.toBeNull()
    rerender(
      <Composer
        view={turn1View()}
        sessionId="s1"
        api={fakeApi()}
        queue={[]}
        pet={{ enabled: false, coat: 'purple' }}
      />
    )
    expect(container.querySelector('.pet')).toBeNull()
  })

  test('shows "All done" for 4 seconds after a turn ends, then goes back to idle', () => {
    vi.useFakeTimers()
    const running = applyHostEvent(turn1View(), { kind: 'turn_start', text: 'x' })
    const ended = applyHostEvent(running, {
      kind: 'turn_end',
      result: { stopReason: 'end_turn' }
    })
    const ui = (v: typeof running): React.JSX.Element => (
      <Composer
        view={v}
        sessionId="s1"
        api={fakeApi()}
        queue={[]}
        pet={{ enabled: true, coat: 'purple' }}
      />
    )
    const { container, rerender } = render(ui(running))
    expect(container.querySelector('.pet')).toHaveAttribute('data-mood', 'work')
    rerender(ui(ended))
    expect(container.querySelector('.pet')).toHaveAttribute('data-mood', 'done')
    expect(container.querySelector('.pet-bubble')).toHaveTextContent('All done')
    act(() => void vi.advanceTimersByTime(4100))
    expect(container.querySelector('.pet')).toHaveAttribute('data-mood', 'idle')
    expect(container.querySelector('.pet-bubble')).toBeNull()
  })
})

describe('on the welcome page', () => {
  test('the pet sits above the input and follows the switch', () => {
    const { container, rerender } = render(
      <Welcome api={fakeApi()} onCreated={vi.fn()} pet={{ enabled: true, coat: 'black' }} />
    )
    const pet = container.querySelector('.composer > .pet')
    expect(pet).toHaveAttribute('data-mood', 'idle')
    expect(pet).toHaveClass('pet-black')
    rerender(
      <Welcome api={fakeApi()} onCreated={vi.fn()} pet={{ enabled: false, coat: 'black' }} />
    )
    expect(container.querySelector('.pet')).toBeNull()
  })
  test('without the prop there is no pet', () => {
    const { container } = render(<Welcome api={fakeApi()} onCreated={vi.fn()} />)
    expect(container.querySelector('.pet')).toBeNull()
  })
})

describe('settings', () => {
  const host = (appearance: Partial<typeof DEFAULT_SETTINGS.appearance> = {}) =>
    ({
      settings: {
        ...DEFAULT_SETTINGS,
        appearance: { ...DEFAULT_SETTINGS.appearance, ...appearance }
      },
      catalogRefresh: { state: 'idle' },
      refreshCatalog: vi.fn(async () => ({ catalog: null, usage: {} as never, ok: true })),
      updateSettings: vi.fn(async () => {})
    }) as never
  test('picking a coat saves it', async () => {
    const h = host()
    render(<GeneralSection host={h} api={fakeApi()} configOptions={[]} />)
    const group = screen.getByRole('radiogroup', { name: 'Fur' })
    expect(group.querySelectorAll('input')).toHaveLength(PET_COATS.length)
    await userEvent.click(screen.getByRole('radio', { name: 'Black cat' }))
    expect(h.updateSettings).toHaveBeenCalledWith({ appearance: { petCoat: 'black' } })
  })
  test('with the pet off the coat choice is disabled', () => {
    render(<GeneralSection host={host({ pet: false })} api={fakeApi()} configOptions={[]} />)
    for (const r of screen.getAllByRole('radio', { name: /cat$/ })) expect(r).toBeDisabled()
  })
})

describe('tray setting', () => {
  test('the checkbox shows the setting and saves a change', async () => {
    const h = {
      settings: { ...DEFAULT_SETTINGS, closeToTray: true },
      catalogRefresh: { state: 'idle' },
      refreshCatalog: vi.fn(async () => ({ catalog: null, usage: {} as never, ok: true })),
      updateSettings: vi.fn(async () => {})
    } as never
    render(<GeneralSection host={h} api={fakeApi()} configOptions={[]} />)
    const box = screen.getByRole('switch', { name: /Keep running in the tray/ })
    expect(box).toBeChecked()
    await userEvent.click(box)
    expect(h.updateSettings).toHaveBeenCalledWith({ closeToTray: false })
  })
})
