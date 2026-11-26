import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { AcpClient } from '../../src/main/agy/acp-client'
import { HostBridgeServer } from '../../src/main/bridge/bridge-server'
import { PromptQueue, type QueueIo } from '../../src/main/queue'
import { SessionManager, uniqueQuestions, type ManagerEvent } from '../../src/main/session-manager'
import type { HostEvent } from '../../src/shared/types'

const FAKE = resolve(__dirname, '../fixtures/fake-agy.mjs')
const PARENT = resolve(__dirname, '../fixtures/parent-with-child.mjs')
const MCP_SCRIPT = resolve(__dirname, '../../resources/agyhost-mcp.mjs')

async function waitFor<T>(fn: () => T | undefined | false, ms = 8000): Promise<T> {
  const start = Date.now()
  for (;;) {
    const v = fn()
    if (v) return v
    if (Date.now() - start > ms) throw new Error('timed out waiting')
    await new Promise((r) => setTimeout(r, 10))
  }
}

describe('SessionManager minors', () => {
  let acp: AcpClient
  let bridge: HostBridgeServer
  let manager: SessionManager
  let events: ManagerEvent[]
  let logFile: string

  beforeEach(async () => {
    const dir = mkdtempSync(join(tmpdir(), 'minor-'))
    logFile = join(dir, 'fake.jsonl')
    process.env.FAKE_AGY_LOG = logFile
    acp = AcpClient.spawn(process.execPath, [FAKE])
    await acp.initialize()
    const queue = new PromptQueue(join(dir, 'queue.json'))
    queue.load()
    events = []
    bridge = new HostBridgeServer((k, t, a) => manager.handleBridgeCall(k, t, a))
    await bridge.start()
    manager = new SessionManager({
      acp,
      bridge,
      queue,
      nodeExecPath: process.execPath,
      mcpScriptPath: MCP_SCRIPT
    })
    manager.on('event', (e: ManagerEvent) => events.push(e))
  })
  afterEach(async () => {
    acp.dispose()
    await bridge.stop()
  })

  const turnEnds = () =>
    events.flatMap((e) =>
      e.type === 'host' && e.event.kind === 'turn_end'
        ? [e.event as Extract<HostEvent, { kind: 'turn_end' }>]
        : []
    )
  const prompts = () =>
    existsSync(logFile)
      ? readFileSync(logFile, 'utf8')
          .trim()
          .split('\n')
          .map((l) => JSON.parse(l))
          .filter((m) => m.method === 'session/prompt')
      : []

  test('M1: Esc racing a normal turn end does not auto-send the queue', async () => {
    const { sessionId } = await manager.newSession('C:\\w')
    manager.send(sessionId, 'ignore-cancel')
    await waitFor(() => prompts().length === 1)
    manager.send(sessionId, 'next')
    manager.cancel(sessionId)
    await waitFor(() => turnEnds().length === 1)
    expect(turnEnds()[0].result.stopReason).toBe('end_turn')
    await new Promise((r) => setTimeout(r, 100))
    expect(prompts()).toHaveLength(1)
    expect(manager.queueList(sessionId).map((q) => q.text)).toEqual(['next'])
  })

  test('M3: a queued message that agy never got to run goes back to the queue', async () => {
    const { sessionId } = await manager.newSession('C:\\w')
    manager.send(sessionId, 'replay')
    expect(manager.send(sessionId, 'crash')).toBe('queued')
    await waitFor(() => events.some((e) => e.type === 'host' && e.event.kind === 'agent_exit'))
    await new Promise((r) => setTimeout(r, 50))
    expect(manager.queueList(sessionId).map((q) => q.text)).toEqual(['crash'])
  })
})

test('M9: duplicate question texts are made unique so answers cannot collide', () => {
  const qs = uniqueQuestions([
    { question: 'Pick one', options: [{ label: 'a' }, { label: 'b' }] },
    { question: 'Pick one', options: [{ label: 'c' }, { label: 'd' }] },
    { question: 'Other', options: [{ label: 'e' }, { label: 'f' }] }
  ])
  expect(qs.map((q) => q.question)).toEqual(['Pick one', 'Pick one (2)', 'Other'])
})

describe('PromptQueue I/O robustness (M2)', () => {
  let dir: string
  let file: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'queue-io-'))
    file = join(dir, 'queue.json')
  })

  const busy = (): never => {
    throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' })
  }

  test('a transiently locked file is retried on load', () => {
    const seed = new PromptQueue(file)
    seed.load()
    seed.enqueue('s', 'keep me')
    let fails = 2
    const io: Partial<QueueIo> = {
      readFileSync: ((p: string, enc: BufferEncoding) =>
        fails-- > 0 ? busy() : readFileSync(p, enc)) as QueueIo['readFileSync']
    }
    const q = new PromptQueue(file, io)
    q.load()
    expect(q.list('s').map((i) => i.text)).toEqual(['keep me'])
  })

  test('a file that stays unreadable is never overwritten by the next save', () => {
    const seed = new PromptQueue(file)
    seed.load()
    seed.enqueue('s', 'precious')
    let locked = true
    const io: Partial<QueueIo> = {
      readFileSync: ((p: string, enc: BufferEncoding) =>
        locked ? busy() : readFileSync(p, enc)) as QueueIo['readFileSync']
    }
    const q = new PromptQueue(file, io)
    q.load()
    expect(() => q.enqueue('s', 'new')).toThrow(/queue file/i)
    expect(readFileSync(file, 'utf8')).toContain('precious')
    locked = false
    q.enqueue('s', 'new')
    expect(q.list('s').map((i) => i.text)).toEqual(['precious', 'new'])
  })

  test('rename EPERM (antivirus / indexer) is retried', () => {
    let fails = 2
    const io: Partial<QueueIo> = {
      renameSync: (a: string, b: string) => {
        if (fails-- > 0) throw Object.assign(new Error('EPERM'), { code: 'EPERM' })
        return renameSync(a, b)
      }
    }
    const q = new PromptQueue(file, io)
    q.load()
    q.enqueue('s', 'x')
    expect(readdirSync(dir)).toEqual(['queue.json'])
    const q2 = new PromptQueue(file)
    q2.load()
    expect(q2.list('s')).toHaveLength(1)
  })

  test('a corrupt file is still backed up (unchanged behaviour)', () => {
    writeFileSync(file, '{oops', 'utf8')
    const q = new PromptQueue(file)
    q.load()
    expect(readdirSync(dir).some((f) => f.startsWith('queue.json.corrupt-'))).toBe(true)
  })
})

test('M7: dispose kills the whole agent process tree', async () => {
  const pidFile = join(mkdtempSync(join(tmpdir(), 'tree-')), 'pid')
  process.env.PID_FILE = pidFile
  const client = AcpClient.spawn(process.execPath, [PARENT])
  const grandchild = Number(
    await waitFor(() => existsSync(pidFile) && readFileSync(pidFile, 'utf8'))
  )
  const alive = (pid: number): boolean => {
    try {
      process.kill(pid, 0)
      return true
    } catch {
      return false
    }
  }
  expect(alive(grandchild)).toBe(true)
  client.dispose()
  await waitFor(() => !alive(grandchild), 5000)
}, 10000)
