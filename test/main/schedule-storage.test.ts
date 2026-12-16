import { mkdtempSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Schedules } from '../../src/main/schedules'
import { SessionForks } from '../../src/main/session-forks'

// Real temporary files. Only the Windows sharing violation on atomic replacement is simulated.
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>()
  return { ...fs, renameSync: vi.fn(fs.renameSync) }
})
let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'agy-schedule-store-'))
})
afterEach(() => {
  vi.mocked(renameSync).mockReset()
  rmSync(dir, { recursive: true, force: true })
})
function failNextRename(code: string): void {
  vi.mocked(renameSync).mockImplementationOnce(() => {
    throw Object.assign(new Error(code), { code })
  })
}
const rule = {
  name: 'Check',
  prompt: 'Summarize',
  once: 2000,
  enabled: true,
  catchUp: false,
  mode: 'default' as const
}

test('a transient file lock on completion persists the final state without repeating the task', async () => {
  const file = join(dir, 'schedules.json')
  const execute = vi.fn(async () => 'child')
  let now = 1000
  const tasks = new Schedules(file, execute, () => now)
  tasks.save('source', dir, rule)
  now = 2000
  await tasks.tick()
  failNextRename('EPERM')
  failNextRename('EBUSY')
  tasks.finish('child', 'done')
  const restored = new Schedules(file, execute, () => now)
  await restored.tick()
  expect(restored.rows[0].history).toEqual([{ time: now, session: 'child', status: 'done' }])
  expect(restored.rows[0].enabled).toBe(false)
  expect(execute).toHaveBeenCalledOnce()
})

test('disk errors leave a paused schedule unapproved and are not silently retried', () => {
  const file = join(dir, 'schedules.json')
  const create = (): Schedules =>
    new Schedules(
      file,
      async () => 'child',
      () => 1000
    )
  const tasks = create()
  const row = tasks.save('source', dir, { ...rule, enabled: false })
  failNextRename('ENOSPC')
  expect(() => tasks.save('source', dir, rule, row.id)).toThrow('ENOSPC')
  expect(tasks.rows[0]).toMatchObject({ enabled: false, approved: false })
  expect(create().rows[0]).toEqual(tasks.rows[0])
})

test('brief locks on a new branch snapshot do not lose the link to its parent', () => {
  const forks = new SessionForks(dir)
  const row = {
    sessionId: 'child',
    title: 'New option',
    cwd: dir,
    updatedAt: new Date().toISOString(),
    fork: { parent: 'source', turn: 1 },
    turns: [{ user: 'question', assistant: 'answer' }]
  }
  failNextRename('EACCES')
  forks.save(row)
  expect(new SessionForks(dir).get('child')).toEqual(row)
})
