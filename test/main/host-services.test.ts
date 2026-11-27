import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AppSettingsStore } from '../../src/main/app-settings'
import { HostServices } from '../../src/main/host-services'
import type { AgyCliResult } from '../../src/shared/agy-cli-data'
import type { HostBroadcast } from '../../src/shared/ipc-contract'

function setup(run: (cmd: string) => Promise<AgyCliResult>) {
  const sent: HostBroadcast[] = []
  const themes: string[] = []
  const settings = new AppSettingsStore(join(mkdtempSync(join(tmpdir(), 'host-')), 's.json'))
  const host = new HostServices({
    settings,
    cli: { run: vi.fn(run), changelog: vi.fn(async () => 'log') } as never,
    broadcast: (e) => sent.push(e),
    applyTheme: (t) => themes.push(t)
  })
  return { host, sent, themes, settings }
}
const ok = (command: 'usage'): AgyCliResult => ({
  ok: true,
  command,
  data: {},
  text: '',
  fetchedAt: 1
})

test('updateSettings saves, broadcasts and applies the theme', () => {
  const { host, sent, themes, settings } = setup(async () => ok('usage'))
  const s = host.updateSettings({ theme: 'light' })
  expect(s.theme).toBe('light')
  expect(settings.get().theme).toBe('light')
  expect(sent).toEqual([{ type: 'settings', settings: s }])
  expect(themes).toEqual(['light'])
})

test('agyCli runs the command and broadcasts the result', async () => {
  const { host, sent } = setup(async () => ok('usage'))
  const r = await host.agyCli('usage', true)
  expect(r.ok).toBe(true)
  expect(sent).toEqual([{ type: 'cli', result: r }])
})

test('a logged-out result marks the agent as logged out', async () => {
  const { host, sent } = setup(async () => ({
    ok: false,
    command: 'credits',
    reason: 'logged-out',
    text: 'Authentication required',
    fetchedAt: 1
  }))
  await host.agyCli('credits')
  expect(host.agentInfo().loggedOut).toBe(true)
  expect(sent).toContainEqual({ type: 'agent', info: null, loggedOut: true })
})

test('setAgentInfo broadcasts the agent and clears logged-out', () => {
  const { host, sent } = setup(async () => ok('usage'))
  const info = {
    authMethods: [],
    promptCapabilities: { image: true, embeddedContext: true },
    canLogout: true
  }
  host.setAgentInfo(info)
  expect(host.agentInfo()).toEqual({ info, loggedOut: false })
  expect(sent.at(-1)).toEqual({ type: 'agent', info, loggedOut: false })
})

test('usageLog returns the entries of the last N days', () => {
  const sent: HostBroadcast[] = []
  const read = vi.fn((since: number) => [{ at: since + 1 }])
  const host = new HostServices({
    settings: new AppSettingsStore(join(mkdtempSync(join(tmpdir(), 'host-')), 's.json')),
    cli: { run: vi.fn(), changelog: vi.fn() } as never,
    broadcast: (e) => sent.push(e),
    applyTheme: () => {},
    usageLog: { read } as never
  })
  const before = Date.now()
  host.usageLog(7)
  const since = read.mock.calls[0][0]
  expect(since).toBeGreaterThanOrEqual(before - 7 * 86_400_000)
  expect(since).toBeLessThan(before - 7 * 86_400_000 + 5_000)
})
