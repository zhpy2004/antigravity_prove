import { shouldHideOnClose, trayLabels, trayStops } from '../../src/main/tray'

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

test('tray targets only active turns and distinguishes ambiguous project names and IDs', () => {
  const first = { cwd: 'C:/a/R&D', sessionId: 'abcdef1-x', cancelRequested: false, stop: vi.fn() }
  const second = { ...first, sessionId: 'abcdef2-y', cancelRequested: true, stop: vi.fn() }
  expect(trayStops('zh', [])).toEqual([])
  expect(trayStops('zh', [first])[0].label).toBe('停止回合 · R&&D · abcdef')
  expect(trayStops('en', [second])[0]).toMatchObject({
    enabled: false,
    label: expect.stringContaining('Stop requested')
  })
  const menu = trayStops('zh', [first, second])[0]
  expect(menu.label).toBe('停止回合')
  expect(menu.submenu).toMatchObject([
    { label: 'R&&D · abcdef1', enabled: true, click: first.stop },
    { label: '已请求停止 · R&&D · abcdef2', enabled: false }
  ])
})
