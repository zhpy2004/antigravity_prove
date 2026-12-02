/** A star's position is a percentage of the window (0-100); r is in px. */
export interface Star {
  x: number
  y: number
  r: number
  opacity: number
  color: string
  sparkle: boolean
}

/** Small seeded PRNG (mulberry32): the same seed always gives the same sky. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const TINTS = ['#cfc4ff', '#bcd4ff']

export function makeStars(seed: number, count = 260, sparkles = 10): Star[] {
  const rnd = mulberry32(seed)
  const make = (sparkle: boolean): Star => ({
    x: rnd() * 100,
    y: rnd() * 100,
    r: sparkle ? 3 + rnd() * 2 : 0.45 + rnd() * 1.05,
    opacity: sparkle ? 0.7 + rnd() * 0.25 : 0.25 + rnd() * 0.55,
    color: rnd() < 0.8 ? '#ffffff' : TINTS[rnd() < 0.5 ? 0 : 1],
    sparkle
  })
  const out: Star[] = []
  for (let i = 0; i < count; i++) out.push(make(false))
  for (let i = 0; i < sparkles; i++) out.push(make(true))
  return out
}
