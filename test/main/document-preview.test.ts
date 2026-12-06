import { EventEmitter } from 'node:events'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { previewDocument } from '../../src/main/document-preview'

const { run, installed } = vi.hoisted(() => ({ run: vi.fn(), installed: vi.fn() }))
vi.mock('node:child_process', () => ({ spawn: run }))
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>()
  return {
    ...fs,
    existsSync: (path: string) => (path.includes('soffice') ? installed() : fs.existsSync(path))
  }
})

const sample = Buffer.from('PK\x03\x04sample')
beforeEach(() => {
  installed.mockReturnValue(true)
  run.mockReset()
})

test('reports a missing converter without starting a process', async () => {
  installed.mockReturnValue(false)
  expect(await previewDocument('.docx', sample)).toMatchObject({ reason: 'officeMissing' })
  expect(run).not.toHaveBeenCalled()
})

test.each([true, false])('isolates and removes conversion files, success=%s', async (success) => {
  let dir = ''
  let input: Buffer | undefined
  let settings = ''
  run.mockImplementation((_binary, args, options) => {
    dir = options.cwd
    input = readFileSync(args.at(-1))
    settings = readFileSync(join(dir, 'profile/user/registrymodifications.xcu'), 'utf8')
    if (success) writeFileSync(join(dir, 'input.pdf'), '%PDF-1.7\n')
    const child = new EventEmitter()
    queueMicrotask(() => child.emit('close', 0))
    return child
  })
  const result = await previewDocument('.docx', sample)
  expect(input).toEqual(sample)
  expect(settings).toContain('DisableMacrosExecution')
  expect(run.mock.calls[0][1]).toContain('--headless')
  expect(run.mock.calls[0][2]).toMatchObject({ windowsHide: true, stdio: 'ignore' })
  expect(existsSync(dir)).toBe(false)
  if (success) expect(result).toMatchObject({ kind: 'pdf' })
  else expect(result).toMatchObject({ reason: 'documentFailed' })
})
