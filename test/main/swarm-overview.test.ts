import { mkdtempSync, mkdirSync, realpathSync, writeFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { swarmOverview } from '../../src/main/swarm-overview'
test('native swarm reads bounded plan, narrator and board for just this session', async () => {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'agy-swarm-')))
  const id = 'aaaaaaaa-1234-5678-aaaa-123456789abc'
  const dir = join(home, '.gemini', 'antigravity-cli', 'brain', id, '.system_generated', 'swarm')
  try {
    mkdirSync(dir, { recursive: true })
    writeFileSync(
      join(dir, 'members.json'),
      JSON.stringify({
        members: { qa: { role: 'verifier', status: 'working', conversation_id: 'never-export' } }
      })
    )
    writeFileSync(
      join(dir, 'plan.json'),
      JSON.stringify({
        goal: { title: 'Demo' },
        tasks: { qa: 'verify' },
        threads: [{ title: 'CI' }]
      })
    )
    writeFileSync(
      join(dir, 'view.json'),
      JSON.stringify({
        headline: 'Review',
        attention: [{ title: 'Approval', actions: [{ target: 'never-export' }] }]
      })
    )
    writeFileSync(join(dir, 'board.jsonl'), '{"agent":"qa","text":"token=secret"}\n{"incomplete":')
    const result = await swarmOverview(home, id)
    expect(result).toMatchObject({
      title: 'Demo',
      headline: 'Review',
      members: [{ name: 'qa', task: 'verify' }],
      posts: [{ agent: 'qa', text: 'token=••••' }]
    })
    expect(JSON.stringify(result)).not.toContain('never-export')
    expect(await swarmOverview(home, '../' + id)).toBeUndefined()
    const other = id.replace('aaa', 'bbb')
    symlinkSync(join(dir, '..', '..'), join(dir, '..', '..', '..', other), 'junction')
    expect(await swarmOverview(home, other)).toBeUndefined()
  } finally {
    rmSync(home, { recursive: true, force: true, maxRetries: 3 })
  }
})

test('screenshot timeline reads only a selected raster file under the posting worker directory', async () => {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'agy-frames-')))
  const id = '00000000-1234-2222-aaaa-123456789abc',
    worker = 'eeeeeeee-9876-5432-aaaa-123456789abc'
  const brain = join(home, '.gemini', 'antigravity-cli', 'brain'),
    dir = join(brain, id, '.system_generated', 'swarm')
  const file = join(brain, worker, 'frame 1.png')
  try {
    mkdirSync(dir, { recursive: true })
    mkdirSync(join(brain, worker))
    writeFileSync(
      join(dir, 'members.json'),
      JSON.stringify({ members: { qa: { role: 'worker', conversation_id: worker } } })
    )
    writeFileSync(file, Buffer.from('89504e470d0a1a0a', 'hex'))
    writeFileSync(
      join(dir, 'board.jsonl'),
      [file, join(brain, id, 'other.png'), file]
        .map((path) => JSON.stringify({ agent: 'qa', text: 'Screenshot: ' + path + ' | narrow' }))
        .join('\n')
    )
    const view = await swarmOverview(home, id)
    expect(view?.screenshots).toHaveLength(1)
    expect(JSON.stringify(view)).not.toContain(worker)
    expect(view?.image).toBeUndefined()
    const key = view!.screenshots![0].key
    expect((await swarmOverview(home, id, key))?.image).toMatch(/^data:image\/png;base64,/)
    await expect(swarmOverview(home, id, file)).rejects.toThrow()
    writeFileSync(file, 'bad')
    await expect(swarmOverview(home, id, key)).rejects.toThrow()
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
