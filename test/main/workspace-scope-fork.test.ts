import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { AcpClient } from '../../src/main/agy/acp-client'
import { HostBridgeServer } from '../../src/main/bridge/bridge-server'
import { PromptQueue } from '../../src/main/queue'
import { SessionForks, type ForkRecord } from '../../src/main/session-forks'
import { SessionManager, type ManagerEvent } from '../../src/main/session-manager'
import { WorkspaceScopeStore } from '../../src/main/workspace-scope-store'
import type { HostEvent } from '../../src/shared/types'

const FAKE = resolve(__dirname, '../fixtures/fake-agy.mjs')
const MCP_SCRIPT = resolve(__dirname, '../../resources/agyhost-mcp.mjs')

const tempDirs: string[] = []
function makeTemp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

let acp: AcpClient
let bridge: HostBridgeServer
let queue: PromptQueue
let forks: SessionForks
let scope: WorkspaceScopeStore
let manager: SessionManager
let events: ManagerEvent[]
let logFile: string
let prevCapFork: string | undefined

const logged = () =>
  readFileSync(logFile, 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l))

const hostEvents = (kind?: HostEvent['kind']) =>
  events.flatMap((e) => (e.type === 'host' && (!kind || e.event.kind === kind) ? [e.event] : []))

async function waitFor<T>(fn: () => T | undefined | false, ms = 8000): Promise<T> {
  const start = Date.now()
  for (;;) {
    const v = fn()
    if (v) return v
    if (Date.now() - start > ms) throw new Error('timed out waiting')
    await new Promise((r) => setTimeout(r, 10))
  }
}

beforeEach(async () => {
  const dir = makeTemp('ws-fork-')
  logFile = join(dir, 'fake.jsonl')
  prevCapFork = process.env.FAKE_AGY_CAP_FORK
  process.env.FAKE_AGY_CAP_FORK = '1'
  process.env.FAKE_AGY_LOG = logFile
  acp = AcpClient.spawn(process.execPath, [FAKE])
  await acp.initialize()
  queue = new PromptQueue(join(dir, 'queue.json'))
  queue.load()
  forks = new SessionForks(join(dir, 'forks'))
  scope = new WorkspaceScopeStore(join(dir, 'workspace-scope.json'))
  events = []
  bridge = new HostBridgeServer((k, t, a) => manager.handleBridgeCall(k, t, a))
  await bridge.start()
  manager = new SessionManager({
    acp,
    bridge,
    queue,
    forks,
    workspaceScope: scope,
    nodeExecPath: process.execPath,
    mcpScriptPath: MCP_SCRIPT
  })
  manager.on('event', (e: ManagerEvent) => events.push(e))
})

afterEach(async () => {
  manager.dispose()
  acp.dispose()
  await bridge.stop()
  if (prevCapFork === undefined) delete process.env.FAKE_AGY_CAP_FORK
  else process.env.FAKE_AGY_CAP_FORK = prevCapFork
  while (tempDirs.length) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true, maxRetries: 3 })
  }
})

test('SessionForks stores native fork records with empty turns and lists them cleanly', () => {
  const dir = makeTemp('forks-native-')
  const store = new SessionForks(dir)
  const record: ForkRecord = {
    sessionId: 'child-native',
    title: 'Native Branch',
    cwd: 'C:\\proj',
    updatedAt: new Date().toISOString(),
    fork: { parent: 'root', turn: 2, mode: 'native' },
    turns: []
  }
  store.save(record)
  const reloaded = new SessionForks(dir)
  expect(reloaded.get('child-native')).toEqual(record)
  expect(reloaded.list([])).toEqual([
    expect.objectContaining({
      sessionId: 'child-native',
      title: 'Native Branch',
      fork: { parent: 'root', turn: 2, mode: 'native' }
    })
  ])
})

test('persists additionalDirectories on newSession, hot-reloads via session/resume, rolls back on failure, and allows removing deleted dirs', async () => {
  const primary = makeTemp('ws-primary-')
  const extraA = makeTemp('ws-extra-a-')
  const extraB = makeTemp('ws-extra-b-')
  const ephemeral = join(makeTemp('ws-ephem-'), 'sub')
  mkdirSync(ephemeral)

  const init = await manager.newSession(primary, undefined, undefined, [
    primary,
    extraA,
    `${extraA}\\`
  ])
  expect(init.additionalDirectories).toEqual([extraA])
  expect(scope.get(init.sessionId)).toEqual([extraA])
  expect(logged().find((m) => m.method === 'session/new').params.additionalDirectories).toEqual([
    extraA
  ])

  // Hot-adding extraB and ephemeral uses session/resume (no session/load).
  await expect(
    manager.setAdditionalDirectories(init.sessionId, [extraA, extraB, ephemeral])
  ).resolves.toBe('reloaded')
  expect(scope.get(init.sessionId)).toEqual([extraA, extraB, ephemeral])
  const resumeReq = logged().find((m) => m.method === 'session/resume')
  expect(resumeReq.params.additionalDirectories).toEqual([extraA, extraB, ephemeral])
  expect(logged().some((m) => m.method === 'session/load')).toBe(false)
  expect(hostEvents('reload')).toEqual([
    { kind: 'reload', phase: 'start', mode: 'resume' },
    { kind: 'reload', phase: 'done', configOptions: expect.any(Array) }
  ])
  expect(hostEvents('workspace_scope').at(-1)).toEqual({
    kind: 'workspace_scope',
    additionalDirectories: [extraA, extraB, ephemeral]
  })

  // Roll back persisted scope if reload fails.
  const resumeSpy = vi.spyOn(acp, 'resumeSession').mockRejectedValueOnce(new Error('boom'))
  const loadSpy = vi.spyOn(acp, 'loadSession').mockRejectedValueOnce(new Error('boom-load'))
  await expect(manager.setAdditionalDirectories(init.sessionId, [extraA])).rejects.toThrow()
  expect(scope.get(init.sessionId)).toEqual([extraA, extraB, ephemeral])
  resumeSpy.mockRestore()
  loadSpy.mockRestore()

  // Removing a directory that was already deleted from disk succeeds without rejecting on the remaining valid dir.
  rmSync(ephemeral, { recursive: true, force: true })
  await expect(manager.setAdditionalDirectories(init.sessionId, [extraA])).resolves.toBe('reloaded')
  expect(scope.get(init.sessionId)).toEqual([extraA])

  // Cold load forwards persisted additionalDirectories.
  await manager.closeSession(init.sessionId)
  const loaded = await manager.loadSession(init.sessionId, primary)
  expect(loaded.additionalDirectories).toEqual([extraA])
  const loadReq = logged()
    .filter((m) => m.method === 'session/load')
    .at(-1)
  expect(loadReq.params.additionalDirectories).toEqual([extraA])
})

test('routes whole-session and tip forks to native session/fork with worktree + Workspace Scope, and mid-session / forced-excerpt forks to SessionForks', async () => {
  const primary = makeTemp('fk-primary-')
  const extra = makeTemp('fk-extra-')
  const wtCwd = makeTemp('fk-wt-')
  const forkFolder = vi.fn(async (_parent: string, cwd: string, _name: string, wt?: boolean) =>
    wt ? wtCwd : cwd
  )
  manager.dispose()
  manager = new SessionManager({
    acp,
    bridge,
    queue,
    forks,
    workspaceScope: scope,
    forkFolder,
    nodeExecPath: process.execPath,
    mcpScriptPath: MCP_SCRIPT
  })
  manager.on('event', (e: ManagerEvent) => events.push(e))

  const promptSpy = vi.spyOn(acp, 'prompt').mockImplementation(async (id, text) => {
    acp.emit('update', id, {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: `Reply ${String(text).slice(-1)}` }
    })
    return { stopReason: 'end_turn' }
  })

  const { sessionId: parent } = await manager.newSession(primary, undefined, undefined, [extra])
  manager.send(parent, 'Ask 1')
  await waitFor(() => hostEvents('turn_end').length === 1)
  manager.send(parent, 'Ask 2')
  await waitFor(() => hostEvents('turn_end').length === 2)

  // 1) Whole-session fork -> native ACP session/fork (no excerpt prefix on next send).
  const whole = await manager.forkSession(parent, null, 'Whole Native')
  expect(whole.mode).toBe('native')
  expect(whole.init.sessionId).not.toBe(parent)
  expect(whole.init.additionalDirectories).toEqual([extra])
  expect(scope.get(whole.init.sessionId)).toEqual([extra])
  expect(forks.get(whole.init.sessionId)?.fork).toEqual({ parent, turn: 2, mode: 'native' })
  expect(forks.get(whole.init.sessionId)?.turns).toEqual([])
  const forkReq = logged().find((m) => m.method === 'session/fork')
  expect(forkReq.params).toMatchObject({
    sessionId: parent,
    cwd: primary,
    additionalDirectories: [extra]
  })
  manager.send(whole.init.sessionId, 'Continue native')
  await waitFor(() => hostEvents('turn_end').length === 3)
  expect(promptSpy).toHaveBeenLastCalledWith(whole.init.sessionId, 'Continue native')

  // Reloading a native fork skips seedBranch so agy replays full native history.
  events.length = 0
  await manager.loadSession(whole.init.sessionId, primary)
  expect(hostEvents('fork_history')).toHaveLength(0)

  // 2) Latest completed turn fork with optional worktree -> native session/fork using worktree cwd.
  const tipWt = await manager.forkSession(parent, 2, 'Tip Worktree', { worktree: true })
  expect(tipWt.mode).toBe('native')
  expect(tipWt.cwd).toBe(wtCwd)
  expect(forkFolder).toHaveBeenCalledWith(parent, primary, 'Tip Worktree', true)
  const forkWtReq = logged()
    .filter((m) => m.method === 'session/fork')
    .at(-1)
  expect(forkWtReq.params).toMatchObject({
    sessionId: parent,
    cwd: wtCwd,
    additionalDirectories: [extra]
  })

  // 3) Earlier mid-session turn fork -> text-excerpt fallback preserving Workspace Scope.
  const mid = await manager.forkSession(parent, 1, 'Mid Excerpt')
  expect(mid.mode).toBe('excerpt')
  expect(forks.get(mid.init.sessionId)?.fork).toEqual({ parent, turn: 1 })
  expect(forks.get(mid.init.sessionId)?.turns).toEqual([{ user: 'Ask 1', assistant: 'Reply 1' }])
  expect(scope.get(mid.init.sessionId)).toEqual([extra])
  manager.send(mid.init.sessionId, 'Branch mid')
  await waitFor(() => hostEvents('turn_end').length === 1)
  const midPrompt = String(promptSpy.mock.calls.at(-1)?.[1])
  expect(midPrompt).toContain('Ask 1')
  expect(midPrompt).not.toContain('Ask 2')

  // 4) Forced excerpt mode on tip turn (used by Edit-and-fork-resend) -> excerpt fallback.
  const forced = await manager.forkSession(parent, 2, 'Edit Resend', { mode: 'excerpt' })
  expect(forced.mode).toBe('excerpt')
  expect(forks.get(forced.init.sessionId)?.fork).toEqual({ parent, turn: 2 })
})

test('removing a Workspace Scope directory with no MCP/feature changes calls closeSession strictly before resumeSession', async () => {
  const primary = makeTemp('ws-ord-primary-')
  const extraA = makeTemp('ws-ord-a-')
  const extraB = makeTemp('ws-ord-b-')
  const { sessionId } = await manager.newSession(primary, undefined, undefined, [extraA, extraB])

  const callOrder: string[] = []
  const origClose = acp.closeSession.bind(acp)
  const origResume = acp.resumeSession.bind(acp)
  const closeSpy = vi.spyOn(acp, 'closeSession').mockImplementation(async (id) => {
    callOrder.push('close')
    return origClose(id)
  })
  const resumeSpy = vi
    .spyOn(acp, 'resumeSession')
    .mockImplementation(async (id, cwd, servers, sys, dirs) => {
      callOrder.push('resume')
      return origResume(id, cwd, servers, sys, dirs)
    })

  await expect(manager.setAdditionalDirectories(sessionId, [extraA])).resolves.toBe('reloaded')
  expect(callOrder).toEqual(['close', 'resume'])
  closeSpy.mockRestore()
  resumeSpy.mockRestore()
})

test('deferred setAdditionalDirectories rolls back cleanly if turn-end reload fails', async () => {
  const primary = makeTemp('ws-def-primary-')
  const extraA = makeTemp('ws-def-a-')
  const extraB = makeTemp('ws-def-b-')
  const { sessionId } = await manager.newSession(primary, undefined, undefined, [extraA])

  // Start a hanging turn so setAdditionalDirectories defers until turn end.
  manager.send(sessionId, 'hang')
  await waitFor(() => manager.isRunning(sessionId))
  await expect(manager.setAdditionalDirectories(sessionId, [extraA, extraB])).resolves.toBe(
    'deferred'
  )
  expect(scope.get(sessionId)).toEqual([extraA, extraB])

  const resumeSpy = vi.spyOn(acp, 'resumeSession').mockRejectedValueOnce(new Error('reload-boom'))
  const loadSpy = vi.spyOn(acp, 'loadSession').mockRejectedValueOnce(new Error('load-boom'))
  manager.cancel(sessionId)
  await waitFor(() => !manager.isRunning(sessionId))
  await waitFor(() => hostEvents('reload').some((e) => e.phase === 'failed'))

  expect(scope.get(sessionId)).toEqual([extraA])
  expect(manager.workspaceRoots(sessionId)).toEqual([primary, extraA])
  expect(hostEvents('workspace_scope').at(-1)).toEqual({
    kind: 'workspace_scope',
    additionalDirectories: [extraA]
  })
  resumeSpy.mockRestore()
  loadSpy.mockRestore()
})
