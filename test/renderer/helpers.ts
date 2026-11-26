import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { vi } from 'vitest'
import { emptyView, applyUpdate } from '../../src/shared/transcript'
import type { AgyApi } from '../../src/shared/ipc-contract'
import type { AcpSessionUpdate, SessionView } from '../../src/shared/types'

export const fx = (n: string) =>
  JSON.parse(readFileSync(resolve(__dirname, '../fixtures', n), 'utf8'))

export function turn1View(): SessionView {
  const init = fx('session-new.json')
  const base = emptyView('s1', {
    configOptions: init.configOptions,
    tierName: 'Antigravity Starter Quota',
    cwd: 'C:\\work\\proj'
  })
  return (fx('turn1-updates.json') as AcpSessionUpdate[]).reduce(applyUpdate, base)
}

export function fakeApi(): AgyApi & { [K in keyof AgyApi]: ReturnType<typeof vi.fn> } {
  return {
    newSession: vi.fn(async () => ({ sessionId: 'new', configOptions: [] })),
    loadSession: vi.fn(async (id: string) => ({ sessionId: id, configOptions: [] })),
    listSessions: vi.fn(async () => []),
    send: vi.fn(async () => 'sent' as const),
    cancel: vi.fn(async () => {}),
    sendNow: vi.fn(async () => {}),
    resolvePermission: vi.fn(async () => {}),
    answerAsk: vi.fn(async () => {}),
    setConfig: vi.fn(async () => {}),
    queueOp: vi.fn(async () => {}),
    queueList: vi.fn(async () => []),
    pickFolder: vi.fn(async () => null),
    restartAgent: vi.fn(async () => {}),
    onEvent: vi.fn(() => () => {})
  } as never
}
