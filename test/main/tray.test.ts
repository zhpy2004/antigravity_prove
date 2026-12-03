import { shouldHideOnClose, trayLabels } from '../../src/main/tray'

test.each([
  [{ quitting: false, closeToTray: true, hasTray: true }, true],
  [{ quitting: true, closeToTray: true, hasTray: true }, false], // really quitting
  [{ quitting: false, closeToTray: false, hasTray: true }, false], // setting off
  [{ quitting: false, closeToTray: true, hasTray: false }, false] // no tray: nothing to reopen from
])('shouldHideOnClose %j → %s', (i, out) => {
  expect(shouldHideOnClose(i)).toBe(out)
})

test('labels exist in both languages and the hint tells how to get back', () => {
  for (const lang of ['zh', 'en'] as const) {
    const l = trayLabels(lang)
    for (const v of Object.values(l)) expect(v.length).toBeGreaterThan(0)
  }
  expect(trayLabels('zh').quit).toBe('退出')
  expect(trayLabels('en').hintBody).toMatch(/tray icon/i)
})
