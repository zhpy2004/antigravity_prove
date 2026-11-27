import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { AcpClient } from '../../src/main/agy/acp-client'
import { saveAttachment, toPromptBlocks } from '../../src/main/attachments'
import { HostBridgeServer } from '../../src/main/bridge/bridge-server'
import { PromptQueue } from '../../src/main/queue'
import { SessionManager, type ManagerEvent } from '../../src/main/session-manager'
import type { Attachment, HostEvent } from '../../src/shared/types'

const PNG = Buffer.from('89504e470d0a1a0a', 'hex') // enough bytes to be "an image"

describe('saveAttachment / toPromptBlocks', () => {
  test('saveAttachment writes the bytes under a fresh name and describes the file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'att-'))
    const a = saveAttachment(dir, 'shot.png', 'image/png', PNG.toString('base64'))
    expect(a).toMatchObject({ kind: 'image', name: 'shot.png', mimeType: 'image/png' })
    expect(a.path.startsWith(dir)).toBe(true)
    expect(a.path).toMatch(/\.png$/)
    expect(readFileSync(a.path)).toEqual(PNG)
    const b = saveAttachment(dir, 'notes', 'text/plain', Buffer.from('hi').toString('base64'))
    expect(b.kind).toBe('file')
    expect(b.path).not.toBe(a.path)
  })

  test('text, image and file become text / image / resource_link blocks', () => {
    const dir = mkdtempSync(join(tmpdir(), 'att-'))
    const img = join(dir, 'a.png')
    writeFileSync(img, PNG)
    const atts: Attachment[] = [
      { kind: 'image', path: img, name: 'a.png', mimeType: 'image/png' },
      { kind: 'file', path: join(dir, 'b.ts'), name: 'b.ts' }
    ]
    writeFileSync(join(dir, 'b.ts'), 'export {}')
    const { blocks, missing } = toPromptBlocks('look', atts)
    expect(missing).toEqual([])
    expect(blocks).toEqual([
      { type: 'text', text: 'look' },
      { type: 'image', data: PNG.toString('base64'), mimeType: 'image/png' },
      { type: 'resource_link', uri: pathToFileURL(join(dir, 'b.ts')).href, name: 'b.ts' }
    ])
    expect(toPromptBlocks('', atts).blocks[0].type).toBe('image')
  })

  test('a missing attachment is skipped with a notice', () => {
    const atts: Attachment[] = [
      { kind: 'image', path: 'C:\\nope\\gone.png', name: 'gone.png', mimeType: 'image/png' }
    ]
    const { blocks, missing } = toPromptBlocks('still send this', atts)
    expect(blocks).toEqual([{ type: 'text', text: 'still send this' }])
    expect(missing).toEqual(['gone.png'])
  })
})

describe('SessionManager with attachments', () => {
  const FAKE = resolve(__dirname, '../fixtures/fake-agy.mjs')
  const MCP_SCRIPT = resolve(__dirname, '../../resources/agyhost-mcp.mjs')
  let acp: AcpClient
  let bridge: HostBridgeServer
  let manager: SessionManager
  let events: ManagerEvent[]
  let logFile: string
  let dir: string

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'attmgr-'))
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

  const prompts = (): { type: string }[][] =>
    existsSync(logFile)
      ? readFileSync(logFile, 'utf8')
          .trim()
          .split('\n')
          .map((l) => JSON.parse(l))
          .filter((m) => m.method === 'session/prompt')
          .map((m) => m.params.prompt)
      : []
  async function waitFor<T>(fn: () => T | undefined | false, ms = 8000): Promise<T> {
    const start = Date.now()
    for (;;) {
      const v = fn()
      if (v) return v
      if (Date.now() - start > ms) throw new Error('timed out waiting')
      await new Promise((r) => setTimeout(r, 10))
    }
  }
  const hostEvents = (kind: HostEvent['kind']) =>
    events.flatMap((e) => (e.type === 'host' && e.event.kind === kind ? [e.event] : []))

  test('send with attachments sends content blocks and reports them on turn_start', async () => {
    const img = join(dir, 'a.png')
    writeFileSync(img, PNG)
    const atts: Attachment[] = [{ kind: 'image', path: img, name: 'a.png', mimeType: 'image/png' }]
    const { sessionId } = await manager.newSession('C:\\w')
    manager.send(sessionId, 'what is this', atts)
    const p = await waitFor(() => prompts()[0])
    expect(p.map((b) => b.type)).toEqual(['text', 'image'])
    expect(hostEvents('turn_start')[0]).toEqual({
      kind: 'turn_start',
      text: 'what is this',
      attachments: atts
    })
  })

  test('a queued message keeps only attachment paths and sends the blocks later', async () => {
    const img = join(dir, 'b.png')
    writeFileSync(img, PNG)
    const atts: Attachment[] = [{ kind: 'image', path: img, name: 'b.png', mimeType: 'image/png' }]
    const { sessionId } = await manager.newSession('C:\\w')
    manager.send(sessionId, 'replay')
    await waitFor(() => hostEvents('turn_start').length === 1)
    expect(manager.send(sessionId, 'second', atts)).toBe('queued')
    const saved = readFileSync(join(dir, 'queue.json'), 'utf8')
    expect(saved).toContain('b.png')
    expect(saved).not.toContain(PNG.toString('base64'))
    const p = await waitFor(() => prompts()[1])
    expect(p.map((b) => b.type)).toEqual(['text', 'image'])
  })

  test('a missing attachment shows a notice and the turn still runs', async () => {
    const { sessionId } = await manager.newSession('C:\\w')
    manager.send(sessionId, 'replay', [
      { kind: 'image', path: 'Z:\\gone\\y.png', name: 'y.png', mimeType: 'image/png' },
      { kind: 'file', path: 'Z:\\gone\\x.ts', name: 'x.ts' }
    ])
    const p = await waitFor(() => prompts()[0])
    expect(p.map((b) => b.type)).toEqual(['text'])
    expect(hostEvents('notice')).toEqual([
      { kind: 'notice', text: 'Attachment not found: y.png' },
      { kind: 'notice', text: 'Attachment not found: x.ts' }
    ])
    await waitFor(() => hostEvents('turn_end').length === 1)
  })
})
