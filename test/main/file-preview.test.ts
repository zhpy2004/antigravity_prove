import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { previewFile } from '../../src/main/file-preview'

let base: string
let cwd: string
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'agy-preview-'))
  cwd = join(base, 'work')
  mkdirSync(cwd)
})
afterEach(() => rmSync(base, { recursive: true, force: true }))

const id = '3894d47a-15ab-487d-81a7-8b5b6d5154f7'

test.each(['antigravity-cli', 'antigravity'])(
  'previews this %s session’s artifacts independently of the workspace',
  async (product) => {
    const root = join(base, '.gemini', product, 'brain', id)
    const scratch = join(root, 'scratch', 'weekly_5_dump.txt')
    mkdirSync(join(root, 'scratch'), { recursive: true })
    writeFileSync(scratch, 'session output')
    writeFileSync(join(root, 'plan.md'), '# Plan')
    const session = { id, home: base }
    expect(await previewFile(cwd, scratch, session)).toEqual({
      kind: 'text',
      text: 'session output'
    })
    expect(await previewFile('', scratch, session)).toEqual({
      kind: 'text',
      text: 'session output'
    })
    expect(await previewFile(cwd, join(root, 'plan.md'), session)).toEqual({
      kind: 'markdown',
      text: '# Plan'
    })
    expect(await previewFile(null, scratch, session)).toMatchObject({ reason: 'denied' })
    expect(await previewFile('', 'relative.txt', session)).toMatchObject({ reason: 'denied' })
    expect(await previewFile(cwd, scratch)).toMatchObject({ reason: 'denied' })
  }
)

test('session preview does not authorize other sessions, internal data, or redirected paths', async () => {
  const brain = join(base, '.gemini', 'antigravity-cli', 'brain')
  const root = join(brain, id)
  const other = join(brain, 'd2cb21e7-9a3b-4cf8-8e67-93a2890507d1')
  mkdirSync(root, { recursive: true })
  mkdirSync(other)
  writeFileSync(join(other, 'other.txt'), 'private')
  symlinkSync(other, join(root, 'scratch'), 'junction')
  const session = { id, home: base }
  for (const path of [
    join(other, 'other.txt'),
    join(root, 'scratch', 'other.txt'),
    join(root, '.system_generated', 'logs', 'transcript.jsonl'),
    join(root, '.env.local'),
    join(root, '.git', 'config'),
    join(root, 'nested', '.gemini', 'settings.json'),
    join(base, '.gemini', 'settings.json'),
    join(brain, id + '-old', 'file.txt')
  ]) {
    expect(await previewFile(base, path, session), path).toMatchObject({ reason: 'denied' })
  }
  expect(
    await previewFile(cwd, join(other, 'other.txt'), {
      id: '../brain/d2cb21e7-9a3b-4cf8-8e67-93a2890507d1',
      home: base
    })
  ).toMatchObject({ reason: 'denied' })
  const linkedId = '00000000-0000-0000-0000-000000000000'
  symlinkSync(other, join(brain, linkedId), 'junction')
  expect(
    await previewFile(cwd, join(brain, linkedId, 'other.txt'), { id: linkedId, home: base })
  ).toMatchObject({ reason: 'denied' })
})

test('reads session-relative Markdown, absolute source files and raster images', async () => {
  writeFileSync(join(cwd, '说明.MD'), '\ufeff# 说明')
  writeFileSync(join(cwd, 'example.ts'), 'const n = 3')
  writeFileSync(join(cwd, 'image.png'), Buffer.from([137, 80, 78, 71]))
  expect(await previewFile(cwd, '说明.MD')).toEqual({ kind: 'markdown', text: '# 说明' })
  expect(await previewFile(cwd, join(cwd, 'example.ts'))).toEqual({
    kind: 'text',
    text: 'const n = 3'
  })
  expect(await previewFile(cwd, 'image.png')).toEqual({
    kind: 'image',
    url: 'data:image/png;base64,iVBORw=='
  })
})

test('returns a PDF as bytes and applies document limits before parsing', async () => {
  const bytes = Buffer.from('%PDF-1.7\n\0binary')
  writeFileSync(join(cwd, '周报 1.PDF'), bytes)
  expect(await previewFile(cwd, '周报 1.PDF')).toEqual({
    kind: 'pdf',
    data: Uint8Array.from(bytes)
  })
  writeFileSync(join(cwd, 'big.docx'), Buffer.alloc(25 * 1024 * 1024 + 1))
  expect(await previewFile(cwd, 'big.docx')).toMatchObject({ reason: 'tooLarge' })
  expect(await previewFile(cwd, '../weekly.docx')).toMatchObject({ reason: 'denied' })
  expect(await previewFile(cwd, '.env.pdf')).toMatchObject({ reason: 'denied' })
})

test.each(['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'rtf', 'pdf'])(
  'rejects mislabeled %s documents before attempting conversion',
  async (extension) => {
    const file = 'broken.' + extension
    writeFileSync(join(cwd, file), '<html>Not a document</html>')
    expect(await previewFile(cwd, file)).toEqual({ kind: 'error', reason: 'documentFailed' })
  }
)

test('denies traversal, sibling prefixes, protected files, devices, streams and junction escapes', async () => {
  const sibling = join(base, 'work-old')
  mkdirSync(sibling)
  writeFileSync(join(sibling, 'secret.txt'), 'private')
  symlinkSync(sibling, join(cwd, 'jump'), 'junction')
  for (const file of [
    null,
    '../work-old/secret.txt',
    join(sibling, 'secret.txt'),
    'jump/secret.txt',
    '.env.local',
    'dir/.gemini/config.json',
    '.git/config',
    '//server/share/a',
    'NUL.txt',
    'a.txt:stream'
  ]) {
    expect(await previewFile(cwd, file), String(file)).toEqual({ kind: 'error', reason: 'denied' })
  }
  expect(await previewFile(null, 'a')).toMatchObject({ reason: 'denied' })
})

test('reports missing, large, binary and invalid UTF-8 files without exposing file contents', async () => {
  writeFileSync(join(cwd, 'big'), Buffer.alloc(1024 * 1024 + 1))
  writeFileSync(join(cwd, 'binary'), Buffer.from([65, 0, 66]))
  writeFileSync(join(cwd, 'bad'), Buffer.from([0xff]))
  expect(await previewFile(cwd, 'missing')).toMatchObject({ reason: 'unavailable' })
  expect(await previewFile(cwd, 'big')).toMatchObject({ reason: 'tooLarge' })
  expect(await previewFile(cwd, 'binary')).toMatchObject({ reason: 'unsupported' })
  expect(await previewFile(cwd, 'bad')).toMatchObject({ reason: 'unsupported' })
})
