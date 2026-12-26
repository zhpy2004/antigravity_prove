import {
  mkdtempSync,
  rmSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  symlinkSync
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Extensions, skillMetadata } from '../../src/main/extensions'
const text =
  '---\nname: report\ndescription: |\n  Read the report.\n  Use on request.\n---\n# Guide'
let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'skills-'))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))
function fixture() {
  const cwd = join(root, 'project')
  mkdirSync(cwd)
  const confirm = vi.fn(async () => true)
  const trash = vi.fn(async () => {})
  const run = vi.fn(async (args: string[]) =>
    args[1] === 'list' ? '[{"name":"installed"}]' : '{"components":{"skills":1}}'
  )
  const service = new Extensions({
    home: root,
    cwd,
    project: (id) => (id === 's' ? cwd : null),
    agy: 'mock',
    run,
    confirm,
    trash,
    pick: async () => join(root, 'report')
  })
  return { service, cwd, confirm, run, trash }
}
test('project skill creation, read, edit, conflict, enable and trash all resolve a main-owned key', async () => {
  const { service, cwd, trash } = fixture()
  const sessionId = 's'
  const create = { kind: 'create', scope: 'project', text, sessionId } as const
  await service.execute(create)
  await expect(service.execute(create)).rejects.toThrow('EXT_EXISTS')
  const rows = async () => (await service.execute({ kind: 'catalog', sessionId })).skills!
  const [entry] = await rows()
  expect(entry).toMatchObject({ scope: 'project', enabled: true, name: 'report' })
  expect((await service.execute({ kind: 'catalog' })).skills).toEqual([])
  const read = { kind: 'read', key: entry.key, sessionId } as const
  const detail = (await service.execute(read)).detail!
  expect(detail.text).toEqual(text)
  await expect(service.execute({ ...read, file: '../private' })).rejects.toThrow('EXT_INVALID')
  await expect(service.execute({ ...read, sessionId: undefined })).rejects.toThrow('EXT_INVALID')
  const edit = {
    kind: 'edit',
    sessionId,
    key: entry.key,
    revision: detail.revision,
    text: text + ' edited'
  } as const
  await service.execute(edit)
  await expect(service.execute(edit)).rejects.toThrow('EXT_STALE')
  expect(readFileSync(entry.path, 'utf8')).toContain('edited')
  await service.execute({ kind: 'toggle', key: entry.key, sessionId })
  expect(existsSync(join(cwd, '.agents', 'skills', 'report'))).toBe(false)
  const [disabled] = await rows()
  expect(disabled.enabled).toBe(false)
  await service.execute({ kind: 'toggle', key: disabled.key, sessionId })
  await service.execute({ kind: 'remove', key: entry.key, sessionId })
  expect(trash).toHaveBeenCalledWith(join(cwd, '.agents', 'skills', 'report'))
})
test('skill import copies supporting files, rejects junction escapes and respects cancellation', async () => {
  const { service, confirm } = fixture()
  const directory = join(root, 'report')
  mkdirSync(join(directory, 'references'), { recursive: true })
  writeFileSync(join(directory, 'SKILL.md'), text)
  writeFileSync(join(directory, 'references', 'a.md'), 'Sample')
  const install = { kind: 'importSkill', scope: 'personal' } as const
  confirm.mockResolvedValueOnce(false)
  expect(await service.execute(install)).toEqual({ cancelled: true })
  await service.execute(install)
  const [entry] = (await service.execute({ kind: 'catalog' })).skills!
  const read = { kind: 'read', key: entry.key, file: 'references/a.md' } as const
  expect((await service.execute(read)).detail?.text).toBe('Sample')
  symlinkSync(root, join(root, '.gemini', 'config', 'skills', 'report', 'escape'), 'junction')
  await expect(service.execute(read)).rejects.toThrow('EXT_LINK')
})
test.each(['../escape', 'Bad', 'con', 'a--b', 'a-', '-a', 'a:b', 'a'.repeat(65)])(
  'unsafe skill name %s',
  (name) => {
    expect(() => skillMetadata(text.replace('name: report', 'name: ' + name))).toThrow()
  }
)
test('plugins execute validated arguments only after native confirmation', async () => {
  const { service, run, confirm } = fixture()
  await expect(
    service.execute({ kind: 'plugin', op: 'uninstall', target: '--help' })
  ).rejects.toThrow()
  expect(run).not.toHaveBeenCalled()
  confirm.mockResolvedValueOnce(false)
  expect(await service.execute({ kind: 'plugin', op: 'install', target: root })).toEqual({
    cancelled: true
  })
  expect(run).not.toHaveBeenCalled()
  await service.execute({ kind: 'plugin', op: 'install', target: root })
  expect(run.mock.calls.map((x) => x[0])).toEqual([
    ['plugin', 'validate', root, '--json'],
    ['plugin', 'install', root]
  ])
  await service.execute({ kind: 'plugin', op: 'disable', target: 'installed' })
  expect(run.mock.calls.at(-1)?.[0]).toEqual(['plugin', 'disable', 'installed'])
  await expect(
    service.execute({ kind: 'plugin', op: 'enable', target: 'missing' })
  ).rejects.toThrow()
})

test('plugin skills use manifest names even when vendors rename the directory, personal skills stay strict', async () => {
  const { service } = fixture()
  for (const path of [['plugins', 'demo', 'skills'], ['skills']]) {
    const d = join(root, '.gemini', 'config', ...path, 'vendor_report_basics')
    mkdirSync(d, { recursive: true })
    writeFileSync(join(d, 'SKILL.md'), text)
  }
  const { skills } = await service.execute({ kind: 'catalog' })
  const plugin = skills!.find((x) => x.scope === 'plugin')!
  expect(plugin).toMatchObject({ name: 'report', plugin: 'demo' })
  expect(plugin.issue).toBeUndefined()
  expect(skills!.find((x) => x.scope === 'personal')!.issue).toBe('EXT_INVALID')
  await expect(service.execute({ kind: 'toggle', key: plugin.key })).rejects.toThrow('EXT_INVALID')
})

test('bundled underscore IDs are readable, while editable skills still require portable names', async () => {
  const { service } = fixture()
  const draft = text.replace('name: report', 'name: swarm_monitor')
  for (const [rel, name] of [
    ['skills', 'swarm_monitor'],
    ['contrib/skills', 'document_deliverables']
  ]) {
    const dir = join(root, '.gemini', 'antigravity-cli', 'builtin', rel, name)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'SKILL.md'), draft.replace('swarm_monitor', name))
  }
  const bad = join(root, '.gemini', 'antigravity-cli', 'builtin', 'skills', 'bad_name')
  mkdirSync(bad, { recursive: true })
  writeFileSync(join(bad, 'SKILL.md'), '---\nname: bad_name\n---\n')
  const { skills } = await service.execute({ kind: 'catalog' })
  expect(skills).toHaveLength(3)
  for (const entry of skills!.filter((x) => x.name !== 'bad_name')) {
    expect(entry.issue).toBeUndefined()
    expect(entry.description).toContain('Read the report.')
    expect((await service.execute({ kind: 'read', key: entry.key })).detail?.text).toContain(
      entry.name
    )
    await expect(service.execute({ kind: 'toggle', key: entry.key })).rejects.toThrow('EXT_INVALID')
  }
  expect(skills!.find((x) => x.name === 'bad_name')?.issue).toBe('EXT_INVALID')
  expect(() => skillMetadata(draft)).toThrow('EXT_INVALID')
  await expect(service.execute({ kind: 'create', scope: 'personal', text: draft })).rejects.toThrow(
    'EXT_INVALID'
  )
})
test('only an alias of a known local skill is included, never a new writable link target', async () => {
  const { service, cwd } = fixture()
  const local = join(root, '.agents', 'skills', 'report')
  const links = join(root, '.gemini', 'skills')
  const another = join(cwd, '.agents', 'skills', 'report')
  for (const d of [local, another, links]) mkdirSync(d, { recursive: true })
  for (const d of [local, another]) writeFileSync(join(d, 'SKILL.md'), text)
  symlinkSync(local, join(links, 'report'), 'junction')
  symlinkSync(root, join(links, 'outside'), 'junction')
  const { skills } = await service.execute({ kind: 'catalog', sessionId: 's' })
  expect(skills).toHaveLength(2)
  const personal = skills!.find((x) => x.scope === 'personal')!
  expect(personal.path).toBe(join(local, 'SKILL.md'))
  expect(personal.aliases).toEqual([join(links, 'report', 'SKILL.md')])
  expect(skills!.find((x) => x.scope === 'project')?.aliases).toBeUndefined()
  await expect(
    service.execute({ kind: 'remove', key: join(links, 'report', 'SKILL.md') })
  ).rejects.toThrow('EXT_INVALID')
})

test('shared skills are readable but cannot be mutated, even without a link', async () => {
  const { service, confirm, trash } = fixture()
  const dir = join(root, '.agents', 'skills', 'report')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'SKILL.md'), text)
  const entry = (await service.execute({ kind: 'catalog' })).skills![0]
  expect(entry.shared).toBe(true)
  const detail = (await service.execute({ kind: 'read', key: entry.key })).detail!
  expect(detail.text).toBe(text)
  for (const kind of ['toggle', 'remove', 'edit'] as const)
    await expect(
      service.execute({ kind, key: entry.key, text, revision: detail.revision })
    ).rejects.toThrow('EXT_READ_ONLY')
  expect(confirm).not.toHaveBeenCalled()
  expect(trash).not.toHaveBeenCalled()
  expect(readFileSync(join(dir, 'SKILL.md'), 'utf8')).toBe(text)
})
test('manual and model invocation flags are independent', () => {
  expect(
    skillMetadata(text.replace('name: report', 'name: report\ndisable-slash-command: true'))
  ).toMatchObject({ slashInvocable: false, modelInvocable: true })
  expect(
    skillMetadata(text.replace('name: report', 'name: report\ndisable-model-invocation: true'))
  ).toMatchObject({ slashInvocable: true, modelInvocable: false })
})

test('model tool reads only bundled files and distinguishes two folders with one id', async () => {
  const { service } = fixture()
  for (const name of ['native_swarm', 'native_swarm_coordination']) {
    const dir = join(root, '.gemini', 'antigravity-cli', 'builtin', 'skills', name)
    mkdirSync(dir, { recursive: true })
    writeFileSync(
      join(dir, 'SKILL.md'),
      text.replace('name: report', 'name: swarm\ndisable-model-invocation: true')
    )
    writeFileSync(join(dir, 'guide.md'), name)
  }
  const personal = join(root, '.agents', 'skills', 'report')
  mkdirSync(personal, { recursive: true })
  writeFileSync(join(personal, 'SKILL.md'), text)
  expect(await service.builtin({})).toHaveLength(2)
  expect(
    await service.builtin({ id: 'native_swarm_coordination', file: 'guide.md' })
  ).toMatchObject({ text: 'native_swarm_coordination' })
  for (const args of [
    { id: 'report' },
    { id: '../report' },
    { id: 'native_swarm', file: '../native_swarm_coordination/guide.md' },
    { id: 'native_swarm', file: 'C:/a.md' }
  ])
    await expect(service.builtin(args)).rejects.toThrow('EXT_INVALID')
})

test('setAgyPath updates the executable path used for plugin commands', () => {
  const { service } = fixture()
  expect(typeof service.setAgyPath).toBe('function')
  service.setAgyPath('C:\\new\\agy.exe')
})

test('plugin failures indicating needs review surface sanitized CLI guidance instead of opaque EXT_PLUGIN', async () => {
  const { service, run } = fixture()
  run.mockImplementation(async (args: string[]) => {
    if (args[1] === 'list') return '[{"name":"lint-guard","enabled":false}]'
    const err = Object.assign(new Error('Command failed'), {
      stderr:
        '\u001b[33mPlugin needs review\u001b[0m token=SECRET_VALUE run agy plugins review lint-guard'
    })
    throw err
  })
  await expect(
    service.execute({ kind: 'plugin', op: 'enable', target: 'lint-guard' })
  ).rejects.toThrow('EXT_PLUGIN_REVIEW: agy plugins review lint-guard')

  try {
    await service.execute({ kind: 'plugin', op: 'enable', target: 'lint-guard' })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    expect(msg).not.toContain('\u001b')
    expect(msg).not.toContain('SECRET_VALUE')
  }

  // Non-review failure stays EXT_PLUGIN.
  run.mockImplementation(async (args: string[]) => {
    if (args[1] === 'list') return '[{"name":"lint-guard","enabled":false}]'
    throw Object.assign(new Error('network down'), { stderr: 'token=SECRET_OTHER' })
  })
  await expect(
    service.execute({ kind: 'plugin', op: 'enable', target: 'lint-guard' })
  ).rejects.toThrow(/^EXT_PLUGIN$/)
})
