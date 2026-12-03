/** Pure parts of the system-tray behaviour (the Electron glue is in index.ts). */

/** Closing the window hides it to the tray instead of quitting, unless the app is quitting. */
export function shouldHideOnClose(i: {
  quitting: boolean
  closeToTray: boolean
  hasTray: boolean
}): boolean {
  return !i.quitting && i.closeToTray && i.hasTray
}

export interface TrayLabels {
  tooltip: string
  show: string
  quit: string
  hintTitle: string
  hintBody: string
}

export function trayLabels(lang: 'zh' | 'en'): TrayLabels {
  return lang === 'zh'
    ? {
        tooltip: 'Antigravity Desktop',
        show: '显示窗口',
        quit: '退出',
        hintTitle: '仍在后台运行',
        hintBody: '点击托盘图标重新打开窗口，右键可以退出。'
      }
    : {
        tooltip: 'Antigravity Desktop',
        show: 'Show window',
        quit: 'Quit',
        hintTitle: 'Still running in the background',
        hintBody: 'Click the tray icon to reopen the window; right-click it to quit.'
      }
}
