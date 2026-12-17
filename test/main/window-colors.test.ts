import { windowColors } from '../../src/main/window-colors'

test('each theme paints its own caption bar and first frame', () => {
  const all = (['sky', 'plain'] as const).flatMap((l) =>
    [true, false].map((d) => windowColors(l, d))
  )
  expect(new Set(all.map((c) => c.titleBar)).size).toBe(4)
  for (const c of all) for (const v of Object.values(c)) expect(v).toMatch(/^#[0-9a-f]{6}$/) // what Electron accepts
})
