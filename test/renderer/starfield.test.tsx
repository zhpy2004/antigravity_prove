import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '../../src/renderer/src/App'
import { Starfield } from '../../src/renderer/src/components/Starfield'
import { makeStars } from '../../src/renderer/src/starfield'
import { fakeApi } from './helpers'

test('makeStars is deterministic and within the spec ranges', () => {
  const a = makeStars(7)
  const b = makeStars(7)
  expect(a).toEqual(b)
  expect(a.filter((s) => !s.sparkle)).toHaveLength(260)
  expect(a.filter((s) => s.sparkle)).toHaveLength(10)
  for (const s of a.filter((s) => !s.sparkle)) {
    expect(s.r).toBeGreaterThanOrEqual(0.45)
    expect(s.r).toBeLessThanOrEqual(1.5)
    expect(s.opacity).toBeGreaterThanOrEqual(0.25)
    expect(s.opacity).toBeLessThanOrEqual(0.8)
    expect(s.x).toBeGreaterThanOrEqual(0)
    expect(s.x).toBeLessThanOrEqual(100)
    expect(s.y).toBeGreaterThanOrEqual(0)
    expect(s.y).toBeLessThanOrEqual(100)
  }
  expect(makeStars(8)).not.toEqual(a)
})

test('the starfield is static and hidden from assistive tech', () => {
  const { container } = render(<Starfield />)
  const svg = container.querySelector('svg.starfield')!
  expect(svg.getAttribute('aria-hidden')).toBe('true')
  expect(container.querySelectorAll('animate, animateTransform')).toHaveLength(0)
})

test('the starfield switch hides it', async () => {
  const api = fakeApi()
  const { container } = render(<App api={api} />)
  expect(await screen.findByRole('button', { name: 'Settings' })).toBeInTheDocument()
  expect(container.querySelector('svg.starfield')).not.toBeNull()
  await userEvent.click(screen.getByRole('button', { name: 'Settings' }))
  await userEvent.click(screen.getByRole('checkbox', { name: /Starfield background/ }))
  expect(api.updateSettings).toHaveBeenCalledWith({ appearance: { starfield: false } })
  expect(container.querySelector('svg.starfield')).toBeNull()
})
