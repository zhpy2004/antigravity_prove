import { existsSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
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

  test('audio attachments save proper extensions and emit audio blocks or fall back to resource_link', () => {
    const dir2 = mkdtempSync(join(tmpdir(), 'att-audio-'))
    const sample = Buffer.from('ID3audio-bytes')
    const saved = saveAttachment(dir2, 'clip.mp3', 'audio/mpeg', sample.toString('base64'))
    expect(saved).toMatchObject({ kind: 'audio', name: 'clip.mp3', mimeType: 'audio/mpeg' })
    expect(saved.path).toMatch(/\.mp3$/)

    const extCases = [
      ['a.mp3', 'audio/mpeg'],
      ['b.wav', 'audio/wav'],
      ['c.m4a', 'audio/mp4'],
      ['d.aac', 'audio/aac'],
      ['e.ogg', 'audio/ogg'],
      ['f.opus', 'audio/opus'],
      ['g.flac', 'audio/flac']
    ] as const
    const atts: Attachment[] = extCases.map(([name, mimeType]) => {
      const p = join(dir2, name)
      writeFileSync(p, sample)
      return { kind: 'audio', path: p, name, mimeType }
    })

    // Supported core sends ACP audio blocks.
    const supported = toPromptBlocks('', atts, undefined, { audioAllowed: true })
    expect(supported.missing).toEqual([])
    expect(supported.blocks).toEqual(
      extCases.map(([, mimeType]) => ({
        type: 'audio',
        data: sample.toString('base64'),
        mimeType
      }))
    )

    // Unsupported core degrades to resource_link.
    const unsupported = toPromptBlocks('', [atts[0]], undefined, { audioAllowed: false })
    expect(unsupported.blocks).toEqual([
      { type: 'resource_link', uri: pathToFileURL(atts[0].path).href, name: 'a.mp3' }
    ])

    // Oversized audio degrades to resource_link without reading bytes inline.
    const oversized = toPromptBlocks('', [atts[0]], undefined, {
      audioAllowed: true,
      maxAudioBytes: 4
    })
    expect(oversized.blocks).toEqual([
      { type: 'resource_link', uri: pathToFileURL(atts[0].path).href, name: 'a.mp3' }
    ])

    // Symlink audio degrades to resource_link instead of inlining target bytes.
    const linkPath = join(dir2, 'link.mp3')
    try {
      symlinkSync(atts[0].path, linkPath)
      const linked = toPromptBlocks(
        '',
        [{ kind: 'audio', path: linkPath, name: 'link.mp3', mimeType: 'audio/mpeg' }],
        undefined,
        { audioAllowed: true }
      )
      expect(linked.blocks).toEqual([
        { type: 'resource_link', uri: pathToFileURL(linkPath).href, name: 'link.mp3' }
      ])
    } catch {
      // Skip symlink assertion if OS denies file symlinks.
    }
  })

  test('empty-text audio/image/file sends pass through direct and queued paths; all-missing empty send does not invoke prompt', async () => {
    const audioPath = join(dir, 'voice.ogg')
    writeFileSync(audioPath, Buffer.from('OggS-data'))
    const imgPath = join(dir, 'pic.png')
    writeFileSync(imgPath, PNG)
    const filePath = join(dir, 'note.txt')
    writeFileSync(filePath, 'hello')

    Object.defineProperty(acp, 'canPromptAudio', { get: () => true, configurable: true })
    const { sessionId } = await manager.newSession('C:\\w')

    const audioAtt: Attachment = {
      kind: 'audio',
      path: audioPath,
      name: 'voice.ogg',
      mimeType: 'audio/ogg'
    }
    const imgAtt: Attachment = {
      kind: 'image',
      path: imgPath,
      name: 'pic.png',
      mimeType: 'image/png'
    }
    const fileAtt: Attachment = { kind: 'file', path: filePath, name: 'note.txt' }

    expect(manager.send(sessionId, '', [imgAtt, audioAtt, fileAtt])).toBe('sent')
    expect(manager.send(sessionId, '', [audioAtt])).toBe('queued')
    const p0 = await waitFor(() => prompts()[0])
    expect(p0.map((b) => b.type)).toEqual(['image', 'audio', 'resource_link'])
    const p1 = await waitFor(() => prompts()[1])
    expect(p1.map((b) => b.type)).toEqual(['audio'])
    await waitFor(() => hostEvents('turn_end').length === 2)

    // All-missing media-only message emits a notice and never calls acp.prompt([]).
    const before = prompts().length
    expect(
      manager.send(sessionId, '', [
        {
          kind: 'audio',
          path: 'Z:\\gone\\missing.mp3',
          name: 'missing.mp3',
          mimeType: 'audio/mpeg'
        }
      ])
    ).toBe('sent')
    await waitFor(() =>
      hostEvents('notice').some(
        (n) => 'text' in n && n.text === 'Attachment not found: missing.mp3'
      )
    )
    expect(prompts()).toHaveLength(before)
    expect(manager.isRunning(sessionId)).toBe(false)
  })

  test('saveAttachment strips MIME parameters, allowlists safe MIME/ext, and enforces decoded byte cap', () => {
    const d = mkdtempSync(join(tmpdir(), 'att-sec-'))
    const clip = Buffer.from('OggS-audio')
    const saved = saveAttachment(d, 'voice.ogg', 'audio/ogg; codecs=opus', clip.toString('base64'))
    expect(saved).toMatchObject({ kind: 'audio', mimeType: 'audio/ogg' })
    expect(saved.path).toMatch(/\.ogg$/)

    // Never fall back to dangerous extensions or NTFS ADS
    const ps1 = saveAttachment(d, 'evil.ps1', 'text/plain', Buffer.from('x').toString('base64'))
    expect(ps1.path).toMatch(/\.bin$/)
    const ads = saveAttachment(
      d,
      'note.txt:stream',
      'application/octet-stream',
      Buffer.from('x').toString('base64')
    )
    expect(ads.path).toMatch(/\.bin$/)

    // Reject unsupported image/audio MIME types instead of trusting filename extension
    expect(() =>
      saveAttachment(d, 'x.ps1', 'audio/x-evil', Buffer.from('x').toString('base64'))
    ).toThrow()
    expect(() =>
      saveAttachment(d, 'x.svg', 'image/svg+xml', Buffer.from('<svg/>').toString('base64'))
    ).toThrow()

    // Enforce decoded byte cap (20 MiB)
    const tooBig = Buffer.alloc(20 * 1024 * 1024 + 1).toString('base64')
    expect(() => saveAttachment(d, 'huge.png', 'image/png', tooBig)).toThrow()
  })

  test('toPromptBlocks rejects symlinked images safely', () => {
    const d = mkdtempSync(join(tmpdir(), 'att-img-link-'))
    const target = join(d, 'real.png')
    writeFileSync(target, PNG)
    const link = join(d, 'link.png')
    try {
      symlinkSync(target, link)
    } catch {
      return
    }
    const { blocks, missing } = toPromptBlocks('', [
      { kind: 'image', path: link, name: 'link.png', mimeType: 'image/png' }
    ])
    expect(blocks).toEqual([])
    expect(missing).toEqual(['link.png'])
  })
})
