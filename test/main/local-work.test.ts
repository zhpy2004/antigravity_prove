import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, mkdirSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PromptQueue } from '../../src/main/queue'
import { SessionManager } from '../../src/main/session-manager'
import { editText } from '../../src/main/file-preview'
import { profiles } from '../../src/main/dev-profiles'
import { nextTime, Schedules } from '../../src/main/schedules'
import { WorkService, validateFindings, reviewPrompt } from '../../src/main/work-service'
import { __setGhExec } from '../../src/main/git/gh'
import { trustedComments, readPull, failing, autoMerge } from '../../src/main/git/pr-monitor'
import type { GitService } from '../../src/main/git/git-service'
import type { ScheduleInput } from '../../src/shared/work'
let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'agy-work-unit-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))
test('editor keeps BOM, line endings, detects stale saves and denies paths outside workspace', async () => {
  const cwd = join(dir, 'project')
  mkdirSync(cwd)
  const file = join(cwd, 'test.ts')
  writeFileSync(file, '\ufeffa\r\n')
  const src = await editText(cwd, file)
  const changed = await editText(cwd, file, { revision: src.revision, text: 'b\n' })
  expect(readFileSync(file, 'utf8')).toBe('\ufeffb\r\n')
  writeFileSync(file, 'external')
  await expect(
    editText(cwd, file, { revision: changed.revision, text: 'clobber' })
  ).rejects.toThrow('CONFLICT')
  expect(readFileSync(file, 'utf8')).toBe('external')
  writeFileSync(join(dir, 'out'), 'secret')
  symlinkSync(dir, join(cwd, 'escape'), 'junction')
  await expect(editText(cwd, 'escape/out')).rejects.toThrow()
  for (const name of ['.mcp.json', '.env', 'bin']) {
    writeFileSync(join(cwd, name), name === 'bin' ? '\0data' : 'private')
    await expect(editText(cwd, name)).rejects.toThrow()
  }
})
test('launch discovery and field compatibility preserve root policy', () => {
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { dev: 'vite' } }))
  expect(profiles(dir)[0].name).toBe('npm run dev')
  mkdirSync(join(dir, '.claude'))
  const save = (env: Record<string, string>): void =>
    writeFileSync(
      join(dir, '.claude', 'launch.json'),
      JSON.stringify({
        autoVerify: false,
        configurations: [
          {
            name: 'x',
            program: 'server.js',
            args: ['--dev'],
            env,
            autoPort: true,
            url: 'http://localhost:8080/page'
          }
        ]
      })
    )
  save({ TEST: 'yes' })
  expect(profiles(dir)[0]).toMatchObject({
    autoVerify: false,
    autoPort: true,
    executable: 'node',
    args: ['server.js', '--dev'],
    url: 'http://localhost:8080/page'
  })
  save({ NODE_OPTIONS: '--require x' })
  expect(() => profiles(dir)).toThrow()
})
const rule: ScheduleInput = {
  name: 'check',
  prompt: 'test',
  mode: 'default',
  enabled: true,
  catchUp: true,
  cron: '*/5 * * * *'
}
test('schedules survive restart, catch up once and never overlap', async () => {
  let now = new Date(2026, 10, 1, 12, 1).getTime()
  const run = vi.fn(async () => 'child')
  const file = join(dir, 'jobs.json')
  const service = new Schedules(file, run, () => now)
  const row = service.save('s', dir, rule)
  expect(row.next).toBe(now + 4 * 60000)
  const restored = new Schedules(file, run, () => now)
  now += 38 * 60000
  await Promise.all([restored.tick(), restored.tick()])
  expect(run).toHaveBeenCalledOnce()
  now += 5 * 60000
  await restored.tick()
  expect(run).toHaveBeenCalledOnce()
  restored.finish('child', 'done')
  await restored.tick()
  expect(run).toHaveBeenCalledTimes(2)
  expect(restored.rows[0].history).toHaveLength(2)
  expect(() => nextTime({ cron: '* * * * * *' }, now)).toThrow()
})
test('one-off jobs skip missed runs when requested and cannot run again', async () => {
  let now = 100000
  const run = vi.fn(async () => 'child')
  const service = new Schedules(join(dir, 'jobs.json'), run, () => now)
  service.save('s', dir, { ...rule, cron: undefined, once: now + 1000, catchUp: false })
  now += 500000
  await service.tick()
  expect(run).not.toHaveBeenCalled()
  expect(service.rows[0].enabled).toBe(false)
})
test('review locations and GitHub author trust are checked', () => {
  const f = { file: 'src/a.ts', line: 3, title: 'risk', detail: 'x', severity: 'medium' }
  expect(validateFindings([f])).toEqual([f])
  expect(() => validateFindings([{ ...f, file: '../bad' }])).toThrow()
  const row = { id: 5, user: { login: 'x' }, body: 'review' }
  expect(
    trustedComments([
      { ...row, author_association: 'OWNER' },
      { ...row, author_association: 'NONE' }
    ])
  ).toHaveLength(1)
})
test('agents can save paused tasks directly and receive the actual local schedule without launching a session', async () => {
  const confirm = vi.fn(async () => false)
  const emit = vi.fn()
  const newSession = vi.fn()
  const m = {
    cwdOf: () => dir,
    newSession,
    loadedIds: () => ['main'],
    isRunning: () => false
  } as unknown as SessionManager
  const file = join(dir, 'jobs.json')
  const service = new WorkService(
    {
      manager: () => m,
      git: {} as GitService,
      emit,
      confirm,
      archived: () => false,
      archive: async () => false,
      title: () => undefined
    },
    file
  )
  const proposal = { name: '日报', prompt: '列出待确认的问题', cron: '0 18 * * 1-5' }
  const create = (args: Record<string, unknown>) =>
    service.model('main', 'work_schedule', args, () => true)
  const receipt = await create(proposal)
  const [row] = new Schedules(file, newSession).rows
  expect(row).toMatchObject({
    ...proposal,
    parent: 'main',
    mode: 'default',
    catchUp: false,
    enabled: false
  })
  expect(receipt).toMatchObject({
    id: row.id,
    name: row.name,
    enabled: false,
    cron: proposal.cron,
    next: row.next,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone
  })
  expect(emit).toHaveBeenCalledWith({ type: 'work-change', sessionId: 'main' })
  expect(newSession).not.toHaveBeenCalled()
  expect(confirm).not.toHaveBeenCalled()
  await expect(create({ ...proposal, enabled: 'false' })).rejects.toThrow('SCHEDULE_INPUT')
  await expect(create({ ...proposal, cron: '* * * * * *' })).rejects.toThrow('SCHEDULE_CRON')
  await expect(create({ ...proposal, cron: undefined, once: 10 })).rejects.toThrow('SCHEDULE_DATE')
  expect(await create({ ...proposal, enabled: true })).toEqual({ cancelled: true })
  expect(confirm).toHaveBeenCalledOnce()
  expect(service.schedules.rows).toHaveLength(1)
  const enable = (enabled: boolean) => service.act('main', { kind: 'enable', id: row.id, enabled })
  expect((await enable(true)).schedules[0].enabled).toBe(false)
  confirm.mockResolvedValueOnce(true)
  expect((await enable(true)).schedules[0].enabled).toBe(true)
  await enable(false)
  expect((await enable(true)).schedules[0].enabled).toBe(true)
  expect(confirm).toHaveBeenCalledTimes(3)
  const edited = { ...row, prompt: '新的执行内容', approved: true }
  await service.act('main', { kind: 'save', id: row.id, value: edited })
  expect((await enable(true)).schedules[0].enabled).toBe(false)
  expect(confirm).toHaveBeenCalledTimes(4)
  expect(newSession).not.toHaveBeenCalled()
})
test('immediate completion and RPC failures release a scheduled job for the next run', async () => {
  let seq = 0
  const manager = {
    cwdOf: () => dir,
    loadedIds: () => ['main'],
    isRunning: () => false,
    newSession: async () => ({ sessionId: 'run-' + ++seq, configOptions: [] }),
    send: (id: string) => {
      service.event({
        sessionId: id,
        type: 'host',
        event:
          seq === 1
            ? { kind: 'turn_error', message: 'quota' }
            : { kind: 'turn_end', result: { stopReason: 'end_turn' } }
      })
    }
  } as unknown as SessionManager
  const service = new WorkService(
    {
      manager: () => manager,
      git: {} as GitService,
      emit: vi.fn(),
      confirm: async () => true,
      archived: () => false,
      archive: async () => false,
      title: () => undefined
    },
    join(dir, 'jobs.json')
  )
  const task = service.schedules.save('main', dir, rule)
  await service.schedules.run(task)
  expect(task.history[0]).toMatchObject({ session: 'run-1', status: 'failed' })
  await service.schedules.run(task)
  expect(task.history[0]).toMatchObject({ session: 'run-2', status: 'done' })
  await expect(
    service.model('run-2', 'work_schedule', rule as unknown as Record<string, unknown>, () => true)
  ).rejects.toThrow('WORK_DEPTH')
})
test('project children, targeted messages, approvals and isolated review reports', async () => {
  const send = vi.fn(),
    emit = vi.fn(),
    approve = vi.fn(async () => true)
  let n = 0
  const m = {
    cwdOf: (id: string) => (id === 'other' ? tmpdir() : dir),
    loadedIds: () => ['main', 'other', 'child1', 'child2', 'child3'],
    isRunning: () => false,
    send,
    setConfig: async () => undefined,
    newSession: async () => ({
      sessionId: 'child' + ++n,
      configOptions: [
        { id: 'mode', currentValue: 'plan', options: [{ value: 'plan' }, { value: 'default' }] }
      ]
    })
  } as unknown as SessionManager
  const service = new WorkService(
    {
      manager: () => m,
      git: {
        gitDiff: async () => ({
          patch: 'diff --git a/foo b/foo\n--- a/foo\n+++ b/foo\n@@ -1 +1 @@\n-a\n+b\n'
        })
      } as unknown as GitService,
      emit,
      confirm: approve,
      archived: () => false,
      archive: async () => false,
      title: () => undefined
    },
    join(dir, 'jobs.json')
  )
  const proposal = {
    name: 'daily',
    enabled: true,
    prompt: 'Read the report',
    cron: '0 10 * * *',
    mode: 'accept-edits',
    mcp: ['untrusted']
  }
  approve.mockResolvedValueOnce(false)
  expect(await service.model('main', 'work_schedule', proposal, () => true)).toEqual({
    cancelled: true
  })
  await expect(
    service.model('main', 'work_schedule', { ...proposal, once: Date.now() + 50000 }, () => true)
  ).rejects.toThrow('SCHEDULE_INPUT')
  let active = true
  approve.mockImplementationOnce(async () => {
    active = false
    return true
  })
  expect(await service.model('main', 'work_schedule', proposal, () => active)).toEqual({
    cancelled: true
  })
  expect((await service.act('main', { kind: 'list' })).schedules).toHaveLength(0)
  expect(await service.model('main', 'work_schedule', proposal, () => true)).toMatchObject({
    id: expect.any(String)
  })
  const saved = (await service.act('main', { kind: 'list' })).schedules
  expect(saved).toHaveLength(1)
  expect(saved[0]).toMatchObject({ mode: 'default', enabled: true, catchUp: false })
  expect(saved[0].mcp).toBeUndefined()
  const view = await service.act('main', { kind: 'spawn', prompts: ['a', 'b'] })
  expect(view.runs).toHaveLength(2)
  expect(view.sessions.some((s) => s.id === 'other')).toBe(false)
  await expect(service.act('main', { kind: 'message', id: 'other', text: 'x' })).rejects.toThrow()
  await service.act('main', { kind: 'message', id: 'child1', text: 'ok' })
  expect(send).toHaveBeenLastCalledWith('child1', expect.stringContaining('main'))
  await service.act('main', { kind: 'review' })
  await expect(
    service.model('child1', 'work_review_report', { findings: [] }, () => true)
  ).rejects.toThrow()
  await service.model('child3', 'work_review_report', { findings: [] }, () => true)
  expect((await service.act('main', { kind: 'list' })).reported).toBe(true)
  approve.mockResolvedValue(false)
  expect(
    await service.model('main', 'work_message', { id: 'child1', text: 'bad' }, () => true)
  ).toEqual({ cancelled: true })
  expect(send).toHaveBeenCalledTimes(4)
})

test('review sends only text hunks and masks credentials', () => {
  const patch = (name: string, line: string) =>
    'diff --git a/' +
    name +
    ' b/' +
    name +
    '\n--- a/' +
    name +
    '\n+++ b/' +
    name +
    '\n@@ -1 +1 @@\n-a\n+' +
    line +
    '\n'
  const prompt = reviewPrompt(
    patch('.env.local', 'never-share') +
      patch('.mcp.json', 'private-host') +
      patch('test.ts', 'token=abcdef')
  )
  expect(prompt).toContain('test.ts')
  expect(prompt).not.toMatch(/never-share|private-host|abcdef/)
  expect(() => reviewPrompt(patch('secret.pem', 'no'))).toThrow('REVIEW_NO_DIFF')
})
test('PR reads bind to the branch, reject forks and lock auto merge to the displayed head', async () => {
  const git = {
    gitPr: async () => ({
      gh: { github: { owner: 'org', repo: 'demo' } },
      branch: 'feat',
      pr: { number: 55 }
    })
  } as unknown as GitService
  const data = {
    title: 'PR',
    url: 'https://github.com/org/demo/pull/55',
    headRefOid: 'a'.repeat(40),
    headRefName: 'feat',
    state: 'OPEN',
    isCrossRepository: false,
    statusCheckRollup: [
      { name: 'unit', conclusion: 'FAILURE', detailsUrl: 'https://example.invalid/test' }
    ]
  }
  const calls: string[][] = []
  __setGhExec((_cmd, args, _opts, cb) => {
    calls.push(args)
    cb(null, JSON.stringify(args[1] === 'view' ? data : []), '')
  })
  try {
    const pull = await readPull(git, 's', dir)
    expect(failing(pull!)).toEqual(['unit'])
    expect(pull!.checks[0].url).toBeUndefined()
    await autoMerge(pull!, true)
    expect(calls.at(-1)).toEqual([
      'pr',
      'merge',
      '55',
      '-R',
      'org/demo',
      '--auto',
      '--squash',
      '--match-head-commit',
      data.headRefOid
    ])
    await expect(
      autoMerge({ ...pull!, checks: [{ name: 'unit', state: 'SUCCESS' }] }, true)
    ).rejects.toThrow('PR_READY')
    data.isCrossRepository = true
    await expect(readPull(git, 's', dir)).rejects.toThrow('PR_BINDING')
    data.isCrossRepository = false
    data.headRefName = 'other'
    await expect(readPull(git, 's', dir)).rejects.toThrow('PR_BINDING')
  } finally {
    __setGhExec(null)
  }
})

test('organization stays on this desktop, survives restart and checks scope and approval', async () => {
  const confirm = vi.fn(async () => true)
  const manager = {
    cwdOf: (id: string) => (id === 'other' ? tmpdir() : dir),
    isRunning: () => false
  } as unknown as SessionManager
  const create = () =>
    new WorkService(
      {
        manager: () => manager,
        git: {} as GitService,
        emit: vi.fn(),
        confirm,
        archived: () => false,
        archive: async () => false,
        title: () => undefined
      },
      join(dir, 'local.json')
    )
  const service = create()
  const patch = {
    labels: { pinned: true, starred: true, tags: ['qa', 'qa'], conversationGroupId: 'release' }
  }
  await expect(
    service.model('main', 'work_organize', { ...patch, id: 'other' }, () => true)
  ).rejects.toThrow()
  confirm.mockResolvedValueOnce(false)
  expect(await service.model('main', 'work_organize', patch, () => true)).toEqual({
    cancelled: true
  })
  expect(service.labels.get('main')).toBeUndefined()
  await service.model('main', 'work_organize', patch, () => true)
  expect(create().labels.get('main')).toEqual({ ...patch.labels, tags: ['qa'] })
  expect(() => service.labels.change('main', { tags: [null] })).toThrow()
  expect(() => service.labels.change('main', { delete: true })).toThrow()
  expect(service.labels.change('main', { tags: [], starred: false })).toMatchObject({
    tags: [],
    starred: false,
    pinned: true
  })
})

test('hasActiveRuns tracks starting and running work runs, and cli getter resolves dynamically', async () => {
  let resolveNew!: (v: unknown) => void
  let currentCli = 'C:\\old\\agy.exe'
  const getCli = vi.fn(() => currentCli)
  const m = {
    cwdOf: () => dir,
    loadedIds: () => ['main'],
    isRunning: () => false,
    send: vi.fn(),
    setConfig: async () => undefined,
    newSession: () =>
      new Promise((resolve) => {
        resolveNew = resolve
      })
  } as unknown as SessionManager
  const service = new WorkService(
    {
      cli: getCli,
      manager: () => m,
      git: {} as GitService,
      emit: vi.fn(),
      confirm: async () => true,
      archived: () => false,
      archive: async () => false,
      title: () => undefined
    },
    join(dir, 'dyn.json')
  )
  expect(service.hasActiveRuns()).toBe(false)
  const launching = service.act('main', { kind: 'spawn', prompts: ['hello'] })
  expect(service.hasActiveRuns()).toBe(true)
  resolveNew({
    sessionId: 'child-dyn',
    configOptions: [{ id: 'mode', currentValue: 'default', options: [{ value: 'default' }] }]
  })
  await launching
  expect(service.hasActiveRuns()).toBe(true)

  service.event({
    sessionId: 'child-dyn',
    type: 'host',
    event: { kind: 'turn_end', result: { stopReason: 'end_turn' } }
  })
  expect(service.hasActiveRuns()).toBe(false)

  // Dynamic cli getter is read on archived conversation delete rather than captured at construction.
  currentCli = 'C:\\new\\agy.exe'
  const err = await service
    .model('main', 'work_conversations', { action: 'delete', id: 'missing-id' }, () => true)
    .catch((e: Error) => e)
  expect(getCli).toHaveBeenCalledTimes(1)
  expect(err).toBeDefined()
})

test('permanent cleanup is exact-id, single-match and checks eligibility again after approval', async () => {
  const { cleanArchivedConversation } = await import('../../src/main/conversation-clean')
  const id = '00001111-1234-5678-aaaa-123456789abc'
  const run = vi.fn<(args: string[]) => Promise<string>>(
    async () =>
      'Matched 1 conversation(s) to delete (480 KB on disk):\n  ' +
      id +
      '   480 KB\nDry run only; no changes made.'
  )
  const eligible = vi.fn(async () => true)
  const approve = vi.fn(async () => false)
  const clean = (target: string) =>
    cleanArchivedConversation(target, 'agy.exe', eligible, approve, run)
  await expect(clean('--all')).rejects.toThrow()
  expect(run).not.toHaveBeenCalled()
  await expect(clean(id)).resolves.toBe(false)
  expect(run).toHaveBeenCalledTimes(1)
  run.mockResolvedValueOnce('Matched 2 conversation(s) to delete')
  await expect(clean(id)).rejects.toThrow()
  approve.mockResolvedValue(true)
  eligible.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
  expect(await clean(id)).toBe(false)
  expect(run.mock.calls.every(([args]) => args.includes('--dry-run'))).toBe(true)
  expect(await clean(id)).toBe(true)
  expect(run).toHaveBeenLastCalledWith(['conversations', 'clean', '--yes', id])
})

test('scheduled tasks abort with structured error instead of substituting a retired model', async () => {
  const send = vi.fn(),
    setConfig = vi.fn(async () => undefined),
    emit = vi.fn(),
    file = join(dir, 'retired-jobs.json')
  // Seed a legacy history entry without error/model fields to ensure backward compatibility.
  const future = Date.now() + 3600000
  writeFileSync(
    file,
    JSON.stringify([
      {
        id: 'legacy-1',
        parent: 'main',
        cwd: dir,
        name: 'Nightly audit',
        prompt: 'Check dependencies',
        once: future,
        next: future,
        enabled: true,
        catchUp: false,
        model: 'claude-sonnet-4-6',
        mode: 'default',
        history: [{ time: Date.now() - 60000, status: 'done', session: 'old-s' }]
      }
    ])
  )
  let configOptions = [
    {
      id: 'model',
      name: 'Model',
      currentValue: 'gemini-4-hydrogen',
      options: [{ value: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen' }]
    },
    {
      id: 'mode',
      name: 'Mode',
      currentValue: 'default',
      options: [
        { value: 'default', name: 'Default' },
        { value: 'plan', name: 'Plan' }
      ]
    }
  ]
  const manager = {
    cwdOf: () => dir,
    loadedIds: () => ['main'],
    isRunning: () => false,
    send,
    setConfig,
    newSession: async () => ({ sessionId: 'child-retired', configOptions })
  } as unknown as SessionManager
  const service = new WorkService(
    {
      manager: () => manager,
      git: {} as GitService,
      emit,
      confirm: async () => true,
      archived: () => false,
      archive: async () => false,
      title: () => undefined
    },
    file
  )
  let caught: unknown
  try {
    await service.act('main', { kind: 'run', id: 'legacy-1' })
  } catch (e) {
    caught = e
  }
  expect(caught).toBeInstanceOf(Error)
  expect(caught).toMatchObject({
    code: 'WORK_MODEL_UNAVAILABLE',
    model: 'claude-sonnet-4-6',
    message: 'WORK_MODEL_UNAVAILABLE:claude-sonnet-4-6'
  })
  expect(setConfig).not.toHaveBeenCalled()
  expect(send).not.toHaveBeenCalled()
  expect(emit).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'work-open' }))
  const persisted = JSON.parse(readFileSync(file, 'utf8'))
  expect(persisted[0].history[0]).toMatchObject({
    status: 'failed',
    error: 'WORK_MODEL_UNAVAILABLE',
    model: 'claude-sonnet-4-6'
  })
  expect(persisted[0].history[1]).toEqual({
    time: expect.any(Number),
    status: 'done',
    session: 'old-s'
  })

  // Missing model dimension altogether also fails explicitly without sending a prompt.
  configOptions = [
    {
      id: 'mode',
      name: 'Mode',
      currentValue: 'default',
      options: [{ value: 'default', name: 'Default' }]
    }
  ]
  await expect(service.act('main', { kind: 'run', id: 'legacy-1' })).rejects.toMatchObject({
    code: 'WORK_MODEL_UNAVAILABLE',
    model: 'claude-sonnet-4-6'
  })
  expect(send).not.toHaveBeenCalled()

  // Invalid non-model config (mode) keeps existing WORK_CONFIG semantics.
  service.schedules.save(
    'main',
    dir,
    {
      name: 'Bad mode',
      prompt: 'Check',
      once: Date.now() + 3600000,
      enabled: true,
      catchUp: false,
      model: undefined,
      mode: 'plan'
    },
    'legacy-1'
  )
  await expect(service.act('main', { kind: 'run', id: 'legacy-1' })).rejects.toThrow('WORK_CONFIG')
  expect(send).not.toHaveBeenCalled()
})

test('aborted WorkService launches close leaked sessions so SessionManager stays idle', async () => {
  let seq = 0
  const closedIds: string[] = []
  const unregisteredKeys: string[] = []
  const acp = Object.assign(new EventEmitter(), {
    canCloseSession: true,
    onPermissionRequest: () => {},
    newSession: vi.fn(async () => ({
      sessionId: `probe-${++seq}`,
      configOptions: [
        {
          id: 'model',
          name: 'Model',
          currentValue: 'gemini-4-hydrogen',
          options: [{ value: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen' }]
        },
        {
          id: 'mode',
          name: 'Mode',
          currentValue: 'default',
          options: [{ value: 'default', name: 'Default' }]
        }
      ]
    })),
    closeSession: vi.fn(async (sessionId: string) => {
      closedIds.push(sessionId)
      if (sessionId === 'probe-1') throw new Error('close failed transiently')
    }),
    setConfigOption: vi.fn(async () => undefined)
  })
  const bridge = {
    url: 'http://127.0.0.1:0',
    registerSession: () => ({ hostKey: `hk-${seq + 1}`, token: 'tok' }),
    unregisterSession: vi.fn((key: string) => unregisteredKeys.push(key))
  }
  const queue = new PromptQueue(join(dir, 'q.json'))
  queue.load()
  const manager = new SessionManager({
    acp: acp as never,
    bridge: bridge as never,
    queue,
    nodeExecPath: process.execPath,
    mcpScriptPath: 'agyhost-mcp.mjs',
    mcp: {
      selected: () => [],
      list: () => [],
      remember: () => {},
      mount: async (
        ids: string[],
        start: (extra: never[]) => Promise<unknown>,
        o: { skip: (id: string, code: string) => void }
      ) => {
        for (const id of ids) if (id === 'missing-server') o.skip(id, 'MCP_MISSING')
        return start([])
      }
    } as never
  })
  expect(manager.isIdle()).toBe(true)

  const file = join(dir, 'leak-jobs.json')
  const emit = vi.fn()
  const service = new WorkService(
    {
      manager: () => manager,
      git: {} as GitService,
      emit,
      confirm: async () => true,
      archived: () => false,
      archive: async () => false,
      title: () => undefined
    },
    file
  )

  const future = Date.now() + 3600000
  const retired = service.schedules.save('parent', dir, {
    name: 'Retired model cron',
    prompt: 'Audit',
    once: future,
    enabled: true,
    catchUp: false,
    model: 'retired-model',
    mode: 'default'
  })
  await expect(service.schedules.run(retired)).rejects.toMatchObject({
    code: 'WORK_MODEL_UNAVAILABLE',
    model: 'retired-model'
  })
  expect(manager.isIdle()).toBe(true)
  expect(closedIds).toEqual(['probe-1'])
  expect(unregisteredKeys).toHaveLength(1)

  const badMode = service.schedules.save('parent', dir, {
    name: 'Bad mode cron',
    prompt: 'Audit',
    once: future,
    enabled: true,
    catchUp: false,
    mode: 'plan'
  })
  await expect(service.schedules.run(badMode)).rejects.toThrow('WORK_CONFIG')
  expect(manager.isIdle()).toBe(true)
  expect(closedIds).toEqual(['probe-1', 'probe-2'])

  const badMcp = service.schedules.save('parent', dir, {
    name: 'Missing mcp cron',
    prompt: 'Audit',
    once: future,
    enabled: true,
    catchUp: false,
    mode: 'default',
    mcp: ['missing-server']
  })
  await expect(service.schedules.run(badMcp)).rejects.toThrow('WORK_MCP')
  expect(manager.isIdle()).toBe(true)
  expect(closedIds).toEqual(['probe-1', 'probe-2', 'probe-3'])

  // Create a real parent session in manager so appMessage can pass cwd check, then abort via valid().
  const parentInit = await manager.newSession(dir)
  expect(manager.isIdle()).toBe(false)
  let checks = 0
  await expect(
    service.appMessage(parentInit.sessionId, 'hi', true, () => ++checks === 1)
  ).rejects.toThrow('WORK_CANCELLED')
  expect(manager.loadedIds()).toEqual([parentInit.sessionId])
  expect(closedIds).toEqual(['probe-1', 'probe-2', 'probe-3', 'probe-5'])
  expect(emit).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'work-open' }))
})
