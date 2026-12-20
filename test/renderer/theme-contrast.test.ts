import { readFileSync } from 'fs'
import { resolve } from 'path'
import { describe, expect, test } from 'vitest'

const css = readFileSync(resolve(process.cwd(), 'src/renderer/src/styles.css'), 'utf8')

type Tokens = Record<string, string>

function parseDecls(block: string): Tokens {
  const out: Tokens = {}
  for (const m of block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[m[1]] = m[2].trim()
  return out
}

/** Body of the first `:root { ... }` rule (declarations contain no nested braces). */
function darkBlock(): string {
  const m = css.match(/:root\s*\{([^}]*)\}/)
  if (!m) throw new Error('no :root block')
  return m[1]
}

/** Body of `:root { ... }` inside the light media query. */
function lightBlock(): string {
  const m = css.match(/@media\s*\(prefers-color-scheme:\s*light\)\s*\{\s*:root\s*\{([^}]*)\}/)
  if (!m) throw new Error('no light :root block')
  return m[1]
}

const dark: Tokens = parseDecls(darkBlock())
// Variables the light theme does not redefine inherit the dark value.
const light: Tokens = { ...dark, ...parseDecls(lightBlock()) }

function parseHex(value: string | undefined, name: string): [number, number, number] {
  const v = (value ?? '').trim()
  const m = v.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)
  if (!m) throw new Error(`${name} is not a #rgb/#rrggbb colour: ${String(value)}`)
  let h = m[1]
  if (h.length === 3)
    h = h
      .split('')
      .map((c) => c + c)
      .join('')
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number]
}

function luminance([r, g, b]: [number, number, number]): number {
  const lin = (c: number): number => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

function contrast(fg: string, bg: string, tokens: Tokens): number {
  const a = luminance(parseHex(tokens[fg], fg))
  const b = luminance(parseHex(tokens[bg], bg))
  const [hi, lo] = a > b ? [a, b] : [b, a]
  return (hi + 0.05) / (lo + 0.05)
}

const DARK_PAIRS: [fg: string, bg: string, min: number][] = [
  ['--text', '--bg', 4.5],
  ['--muted', '--bg', 4.5],
  ['--accent', '--bg', 4.5],
  ['--faint', '--bg', 3],
  ['--ok', '--bg', 3],
  ['--danger', '--bg', 3],
  ['--warn', '--bg', 3],
  ['--accent-text', '--accent-strong', 4.5]
]
const LIGHT_PAIRS: [string, string, number][] = [
  ...DARK_PAIRS,
  ...DARK_PAIRS.filter(([, b]) => b === '--bg').map(([f, , m]): [string, string, number] => [
    f,
    '--bg-2',
    m
  ])
]

describe('theme tokens', () => {
  test('dark tokens match the spec', () => {
    expect(dark['--bg']).toBe('#06050e')
    expect(dark['--accent']).toBe('#9a86ff')
    expect(dark['--accent-strong']).toBe('#7357ff')
    expect(dark['--text']).toBe('#ebe8fa')
    expect(dark['--ok']).toBe('#3ecf8e')
    expect(dark['--danger']).toBe('#ff6b6b')
    expect(dark['--warn']).toBe('#f5b94b')
    expect(dark['--blur']).toBe('14px')
    expect(dark['--radius']).toBe('12px')
    expect(dark['--radius-lg']).toBe('16px')
  })

  test('light tokens match the spec', () => {
    expect(light['--bg']).toBe('#f1effa')
    expect(light['--bg-2']).toBe('#e4e0f6')
    expect(light['--accent']).toBe('#5a44f0')
    expect(light['--accent-strong']).toBe('#5a44f0')
    expect(light['--text']).toBe('#1c1840')
  })

  test('every legacy variable name is still defined', () => {
    const names = [
      '--bg',
      '--sidebar',
      '--surface',
      '--surface-2',
      '--hover',
      '--border',
      '--border-strong',
      '--text',
      '--muted',
      '--faint',
      '--accent',
      '--accent-text',
      '--accent-soft',
      '--danger',
      '--ok',
      '--warn',
      '--plan',
      '--diff-add',
      '--diff-del',
      '--shadow',
      '--glow',
      '--blur',
      '--radius',
      '--radius-lg',
      '--bg-2',
      '--accent-strong'
    ]
    for (const n of names) expect(dark[n], n).toBeTruthy()
  })

  test.each(DARK_PAIRS)('dark %s on %s >= %d:1', (f, b, min) => {
    expect(contrast(f, b, dark)).toBeGreaterThanOrEqual(min)
  })

  test.each(LIGHT_PAIRS)('light %s on %s >= %d:1', (f, b, min) => {
    expect(contrast(f, b, light)).toBeGreaterThanOrEqual(min)
  })
})

const themes = readFileSync(resolve(process.cwd(), 'src/renderer/src/design/themes.css'), 'utf8')

/** Every declaration block for `html[data-visual='on'][data-look=<look>]` itself, in file order. */
function lookTokens(look: string): Tokens[] {
  const rule = new RegExp(`html\\[data-visual='on'\\]\\[data-look='${look}'\\] \\{([^}]*)\\}`, 'g')
  return [...themes.matchAll(rule)].map((m) => parseDecls(m[1]))
}

describe('Dawn and the Minimal themes', () => {
  const [dawnOnly] = lookTokens('sky')
  const [plainDark, plainLightOnly] = lookTokens('plain')
  // The brightest and darkest places text sits on: for Dawn, the sky itself as well as panels.
  const cases: [name: string, tokens: Tokens, surfaces: string[]][] = [
    ['Dawn', dawnOnly, ['#b6cbfd', '#e4d8f4', '#ffc99a', dawnOnly['--night-panel']]],
    ['Minimal dark', plainDark, ['--sidebar', '--bg', '--panel-solid', '--surface-2']],
    [
      'Minimal light',
      { ...plainDark, ...plainLightOnly },
      ['--sidebar', '--bg', '--panel-solid', '--surface-2']
    ]
  ]
  test.each(cases)('%s keeps text, muted and faint text readable', (_name, tokens, surfaces) => {
    for (const surface of surfaces) {
      const t = { ...tokens, surface: surface.startsWith('--') ? tokens[surface] : surface }
      for (const fg of ['--text', '--muted', '--faint'])
        expect(contrast(fg, 'surface', t), `${fg} on ${surface}`).toBeGreaterThanOrEqual(4.5)
      for (const fg of ['--ok', '--danger', '--warn', '--accent'])
        expect(contrast(fg, 'surface', t), `${fg} on ${surface}`).toBeGreaterThanOrEqual(3)
    }
    const button = { ...tokens, white: '#ffffff' }
    expect(contrast('white', '--accent-strong', button)).toBeGreaterThanOrEqual(4.5)
  })
})

describe('no stale styling', () => {
  test('no leftover warm palette or stray fallbacks', () => {
    for (const s of ['#d97757', '217, 119, 87', '#262624', '#30302e', '#1f1e1d', '#3b82f6'])
      expect(css).not.toContain(s)
    // accent as a background must use --accent-strong (white text on --accent fails contrast)
    expect(css).not.toMatch(/background:\s*var\(--accent\)\s*;/)
  })
})
