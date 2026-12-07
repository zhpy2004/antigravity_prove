import type { MenuItemConstructorOptions } from 'electron'
import { folderName } from '../shared/paths'
import type { RunningTurn } from './session-manager'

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

/** Built on right click so an Esc request or a just-finished turn is reflected immediately. */
export function trayStops(lang: 'zh' | 'en', turns: RunningTurn[]): MenuItemConstructorOptions[] {
  if (!turns.length) return []
  const stop = lang === 'zh' ? '停止回合' : 'Stop turn'
  const requested = lang === 'zh' ? '已请求停止' : 'Stop requested'
  const entries = turns.map(({ sessionId, cwd, cancelRequested, stop: click }) => {
    // Disambiguate two sessions in the same project even if their id prefixes match.
    let length = 6
    while (
      length < sessionId.length &&
      turns.some(
        (t) => t.sessionId !== sessionId && t.sessionId.startsWith(sessionId.slice(0, length))
      )
    )
      length++
    const target = (folderName(cwd).slice(0, 48) + ' · ' + sessionId.slice(0, length))
      .replace(/[\r\n\t\u202a-\u202e\u2066-\u2069]/g, '')
      .replace(/&/g, '&&')
    const prefix = cancelRequested ? requested : turns.length === 1 ? stop : ''
    return { label: prefix ? prefix + ' · ' + target : target, enabled: !cancelRequested, click }
  })
  return turns.length === 1 ? entries : [{ label: stop, submenu: entries }]
}
