import type { AppSettings } from '../shared/app-settings'
import type { ManagerEvent } from '../shared/types'

/**
 * Whether a session event deserves a system notification, and its text. Pure: index.ts shows
 * it. The main process can't use the renderer's dictionary (it depends on React), so the three
 * titles carry their own two languages.
 */
const TITLES = {
  en: {
    permission: 'Approval needed',
    ask: 'Antigravity is asking you',
    turnEnd: 'Turn finished',
    wakeup: 'Background task wakeup'
  },
  zh: {
    permission: '需要你的审批',
    ask: 'Agent 在等你回答',
    turnEnd: '回合完成',
    wakeup: '后台任务唤醒'
  }
} as const

const fileName = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p

export function shouldNotify(
  e: ManagerEvent,
  s: AppSettings,
  o: { focused: boolean; lang: 'zh' | 'en'; title?: string }
): { title: string; body: string } | null {
  if (o.focused || e.type !== 'host') return null
  const titles = TITLES[o.lang]
  const ev = e.event
  if (ev.kind === 'permission') {
    if (ev.autoApproved || !s.notifications.permission) return null
    const tc = ev.params.toolCall
    const command = typeof tc.args?.CommandLine === 'string' ? tc.args.CommandLine : undefined
    const loc = tc.locations?.[0]?.path
    return {
      title: titles.permission,
      body: ev.params.preview
        ? (tc.name ?? '')
        : (command ?? (loc ? fileName(loc) : (tc.title ?? tc.name ?? '')))
    }
  }
  if (ev.kind === 'ask') {
    if (!s.notifications.ask) return null
    return { title: titles.ask, body: ev.questions[0]?.question ?? '' }
  }
  if (ev.kind === 'turn_end') {
    if (!s.notifications.turnEnd || ev.result.stopReason === 'cancelled') return null
    return { title: titles.turnEnd, body: o.title ?? '' }
  }
  if (ev.kind === 'wakeup') {
    if (!s.notifications.turnEnd) return null
    return { title: titles.wakeup, body: o.title ?? '' }
  }
  return null
}

/** Keep a shown notification referenced until clicked or closed (a collected one loses its click). */
export function holdUntilDone(
  note: { once(ev: string, cb: () => void): unknown },
  held: Set<object>
): void {
  held.add(note)
  const drop = (): void => void held.delete(note)
  note.once('click', drop)
  note.once('close', drop)
}
