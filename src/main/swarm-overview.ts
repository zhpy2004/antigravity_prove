import { lstat, open, realpath } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join, relative, isAbsolute, sep, extname } from 'node:path'
import type { SwarmOverview } from '../shared/work'
import { maskText } from './mcp-mask'

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
const text = (value: unknown, limit = 240): string =>
  typeof value === 'string' ? maskText(value.slice(0, limit)) : ''
function parse(body: string): Record<string, unknown> {
  try {
    return record(JSON.parse(body))
  } catch {
    return {}
  }
}

// Only the loaded coordinator's fixed files. Screenshots are independently authorized below.
async function read(
  dir: string,
  name: 'plan.json' | 'view.json' | 'members.json' | 'board.jsonl'
): Promise<string> {
  try {
    const path = join(dir, name)
    const meta = await lstat(path)
    if (!meta.isFile() || meta.nlink !== 1 || relative(path, await realpath(path)) !== '') return ''
    const limit = 256 * 1024
    if (meta.size > limit && name !== 'board.jsonl') return ''
    const handle = await open(path, 'r')
    try {
      const opened = await handle.stat()
      if (
        !opened.isFile() ||
        opened.nlink !== 1 ||
        opened.ino !== meta.ino ||
        opened.dev !== meta.dev ||
        relative(path, await realpath(path)) !== ''
      )
        return ''
      const offset = Math.max(0, meta.size - limit)
      const bytes = Buffer.alloc(meta.size - offset)
      const { bytesRead } = await handle.read(bytes, 0, bytes.length, offset)
      const body = bytes.toString('utf8', 0, bytesRead)
      return offset > 0 ? body.slice(body.indexOf('\n') + 1) : body
    } finally {
      await handle.close()
    }
  } catch {
    return ''
  }
}
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i
type Frame = { key: string; agent: string; caption: string; path: string }
function timeline(brain: string, members: [string, unknown][], board: string): Frame[] {
  const roster = new Map(members)
  const frames = new Map<string, Frame>()
  for (const line of board.split('\n')) {
    const post = parse(line)
    if (typeof post.agent !== 'string' || typeof post.text !== 'string') continue
    const member = record(roster.get(post.agent))
    const conv = member.conversation_id
    if (
      typeof conv !== 'string' ||
      !uuid.test(conv) ||
      /coordinator|monitor|narrator/i.test(String(member.role) + ' ' + post.agent)
    )
      continue
    const root = join(brain, conv)
    for (const row of post.text.split('\n')) {
      const m =
        /^\s*(?:[-*]\s*)?Screenshot:\s*`?([^`|]+?\.(?:png|jpe?g|webp))`?\s*(?:\|\s*(.*))?$/i.exec(
          row
        )
      if (!m) continue
      const path = m[1]
      if (!isAbsolute(path) || /^[\\/]{2}|[\0:]/.test(path.replace(/^[a-z]:[\\/]/i, ''))) continue
      const child = relative(root, path)
      if (
        !child ||
        isAbsolute(child) ||
        child
          .split(sep)
          .some(
            (part) => part.startsWith('.') || /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part)
          )
      )
        continue
      const key = createHash('sha256').update(path).digest('hex')
      frames.delete(key)
      frames.set(key, { key, agent: text(post.agent, 80), caption: text(m[2], 80), path })
    }
  }
  return [...frames.values()].slice(-24)
}
async function image(path: string): Promise<string> {
  const denied = (): never => {
    throw Error('SWARM_IMAGE')
  }
  const info = await lstat(path)
  if (
    !info.isFile() ||
    info.nlink !== 1 ||
    info.size > 8 * 1024 * 1024 ||
    relative(path, await realpath(path)) !== ''
  )
    return denied()
  const fh = await open(path, 'r')
  try {
    const f = await fh.stat()
    if (
      !f.isFile() ||
      f.ino !== info.ino ||
      f.dev !== info.dev ||
      f.size !== info.size ||
      f.nlink !== 1 ||
      relative(path, await realpath(path)) !== ''
    )
      return denied()
    const b = Buffer.alloc(info.size)
    const { bytesRead } = await fh.read(b, 0, b.length, 0)
    const type = extname(path).slice(1).toLowerCase().replace(/^jpg$/, 'jpeg')
    if (
      bytesRead !== b.length ||
      !(
        (type === 'png' && b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') ||
        (type === 'jpeg' && b[0] === 255 && b[1] === 216 && b[2] === 255) ||
        (type === 'webp' &&
          b.toString('ascii', 0, 4) === 'RIFF' &&
          b.toString('ascii', 8, 12) === 'WEBP')
      )
    )
      return denied()
    return 'data:image/' + type + ';base64,' + b.toString('base64')
  } finally {
    await fh.close()
  }
}
export async function swarmOverview(
  home: string,
  id: string,
  selected?: string
): Promise<SwarmOverview | undefined> {
  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) return
  for (const product of ['antigravity-cli', 'antigravity']) {
    const dir = join(home, '.gemini', product, 'brain', id, '.system_generated', 'swarm')
    const roster = parse(await read(dir, 'members.json'))
    const members = Object.entries(record(roster.members)).slice(0, 64)
    if (!members.length) continue
    const [plan, view, board] = await Promise.all([
      read(dir, 'plan.json').then(parse),
      read(dir, 'view.json').then(parse),
      read(dir, 'board.jsonl')
    ])
    const shots = timeline(join(home, '.gemini', product, 'brain'), members, board)
    const shot = selected ? shots.find((s) => s.key === selected) : undefined
    if (selected && !shot) throw Error('SWARM_IMAGE')
    const goal = record(plan.goal)
    const tasks = record(plan.tasks)
    return {
      screenshots: shots.map(({ key, agent, caption }) => ({ key, agent, caption })),
      image: shot ? await image(shot.path) : undefined,
      title: text(goal.title) || text(roster.title),
      headline: text(view.headline) || text(goal.line),
      phase: text(record(view.phase).label),
      members: members.map(([name, value]) => {
        const m = record(value)
        return {
          name: text(name, 80),
          role: text(m.role, 60),
          status: m.killed ? 'stopped' : text(m.status, 60),
          task: text(tasks[name])
        }
      }),
      threads: Array.isArray(plan.threads)
        ? plan.threads
            .slice(0, 6)
            .map(record)
            .map((t) => ({
              title: text(t.title),
              goal: text(t.goal),
              tasks: Array.isArray(t.tasks) ? t.tasks.slice(0, 64).map((n) => text(n, 80)) : []
            }))
        : [],
      attention: Array.isArray(view.attention)
        ? view.attention
            .slice(0, 8)
            .map(record)
            .map((a) => ({ title: text(a.title), why: text(a.why) }))
        : [],
      posts: board
        .split('\n')
        .slice(-41)
        .map(parse)
        .filter((m) => typeof m.text === 'string')
        .slice(-40)
        .map((m) => ({
          agent: text(m.agent, 80),
          text: text(String(m.text).replace(/^\s*(?:[-*]\s*)?Screenshot:.*$/gim, '[截图]'), 1200)
        }))
    }
  }
  return undefined
}
