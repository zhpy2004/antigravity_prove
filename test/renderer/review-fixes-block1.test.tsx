import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Composer } from '../../src/renderer/src/components/Composer'
import { AgyConfigSection } from '../../src/renderer/src/settings/AgyConfigSection'
import type { HostState } from '../../src/renderer/src/host-store'
import type { AgyCliCommand, AgyCliResult } from '../../src/shared/agy-cli-data'
import { DEFAULT_SETTINGS } from '../../src/shared/app-settings'
import { applyHostEvent } from '../../src/shared/transcript'
import type { QueuedPrompt } from '../../src/shared/types'
import { fakeApi, turn1View } from './helpers'

const failed = (command: AgyCliCommand): AgyCliResult => ({
  ok: false,
  command,
  reason: 'timeout',
  text: '',
  fetchedAt: 1
})
const hostWith = (cli: HostState['cli']): HostState => ({
  settings: DEFAULT_SETTINGS,
  loaded: true,
  updateSettings: vi.fn(async () => {}),
  agent: { info: null, loggedOut: false },
  cli,
  refreshCli: vi.fn(async () => {})
})

test('agy config page: failed queries say so (not "Asking agy…" forever) and Refresh retries all four', async () => {
  const host = hostWith({
    config: failed('config'),
    permissions: failed('permissions'),
    hooks: failed('hooks'),
    skills: failed('skills')
  })
  render(<AgyConfigSection host={host} />)
  expect(screen.queryByText('Asking agy… (about 8 s)')).toBeNull()
  expect(screen.getAllByText('agy could not be asked right now.').length).toBeGreaterThanOrEqual(4)
  await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  for (const c of ['config', 'permissions', 'hooks', 'skills'])
    expect(host.refreshCli).toHaveBeenCalledWith(c, true)
})

test('"Edit in composer" on a queued message brings its attachments back too', async () => {
  const api = fakeApi()
  const queue: QueuedPrompt[] = [
    {
      id: 'q1',
      sessionId: 's1',
      text: 'later',
      createdAt: 1,
      attachments: [{ kind: 'file', path: 'C:\\w\\spec.md', name: 'spec.md' }]
    }
  ]
  const running = applyHostEvent(turn1View(), { kind: 'turn_start', text: 'x' })
  render(<Composer view={running} sessionId="s1" api={api} queue={queue} />)
  await userEvent.click(screen.getByRole('button', { name: 'Edit in composer' }))
  expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('later')
  expect(screen.getByRole('list', { name: 'Attachments' })).toHaveTextContent('spec.md')
})
