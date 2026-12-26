import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import type { Stats } from 'node:fs'
import {
  copyFile,
  lstat,
  mkdir,
  readFile,
  readdir,
  readlink,
  rename,
  rm,
  writeFile
} from 'node:fs/promises'
import { dirname, join, basename, isAbsolute, resolve } from 'node:path'
import { promisify, stripVTControlCharacters } from 'node:util'
import { parseDocument } from 'yaml'
import { maskText } from './mcp-mask'
import type { PluginToolDef } from '../shared/plugin-api'
import type {
  ExtensionAction,
  ExtensionResult,
  SkillEntry,
  Scope,
  PluginOperation
} from '../shared/extensions'

export const BUILTIN_SKILL_TOOL: PluginToolDef = {
  name: 'skill_builtin',
  description:
    'List official built-in skills or read one of their instruction files. Omit id to list. Use the exact folder id from the list, and only request supporting text files returned by that skill. No project, personal or shared directories.',
  inputSchema: {
    type: 'object',
    properties: { id: { type: 'string' }, file: { type: 'string' } },
    additionalProperties: false
  }
}

interface Options {
  home: string
  cwd: string
  agy: string
  project: (session: string) => string | null
  pick: () => Promise<string | null>
  confirm: (action: string, target: string) => Promise<boolean>
  trash: (path: string) => Promise<void>
  run?: (args: string[], cwd: string) => Promise<string>
}
const digest = (s: string): string => createHash('sha256').update(s).digest('hex')
const safeName = (s: unknown): s is string =>
  typeof s === 'string' &&
  /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(s) &&
  !s.endsWith('.') &&
  !/^(?:aux|con|prn|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s)
const validName = (s: unknown): s is string =>
  typeof s === 'string' &&
  s.length <= 64 &&
  /^[\p{Ll}\p{Lo}\p{Nd}]+(?:-[\p{Ll}\p{Lo}\p{Nd}]+)*$/u.test(s) &&
  !/[.\\/:]/.test(s) &&
  !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(s)
const limit = 512 * 1024
const PLUGIN_REVIEW_ERROR =
  /^EXT_PLUGIN_REVIEW: agy plugins review (?:<name>|[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127})$/

function formatPluginError(raw: unknown, target: string): Error {
  const parts: string[] = []
  if (raw && typeof raw === 'object') {
    if ('message' in raw) parts.push(String(raw.message ?? ''))
    if ('stderr' in raw) parts.push(String(raw.stderr ?? ''))
    if ('stdout' in raw) parts.push(String(raw.stdout ?? ''))
  } else if (raw !== undefined) {
    parts.push(String(raw))
  }
  const clean = maskText(stripVTControlCharacters(parts.join('\n'))).slice(0, 400)
  if (/needs[\s_-]*review|plugins?\s+review/i.test(clean)) {
    const ref = safeName(target) ? target : '<name>'
    return new Error(`EXT_PLUGIN_REVIEW: agy plugins review ${ref}`)
  }
  return new Error('EXT_PLUGIN')
}

function invalid(): never {
  throw new Error('EXT_INVALID')
}
export function skillMetadata(
  text: string,
  builtin = false
): Pick<SkillEntry, 'name' | 'description' | 'modelInvocable' | 'slashInvocable'> {
  if (typeof text !== 'string' || Buffer.byteLength(text) > limit || text.includes('\0'))
    return invalid()
  const start = text.startsWith('\uFEFF') ? 1 : 0
  const openEnd = text.indexOf('\n', start)
  if (openEnd < 0 || !/^---[ \t]*$/.test(text.slice(start, openEnd).replace(/\r$/, '')))
    return invalid()
  let bodyEnd = -1
  let lineStart = openEnd + 1
  while (lineStart <= text.length) {
    const nl = text.indexOf('\n', lineStart)
    const rawEnd = nl < 0 ? text.length : nl
    if (/^---[ \t]*$/.test(text.slice(lineStart, rawEnd).replace(/\r$/, ''))) {
      bodyEnd = lineStart
      break
    }
    if (nl < 0) break
    lineStart = nl + 1
  }
  if (bodyEnd <= openEnd + 1) return invalid()
  const frontBody = text.slice(openEnd + 1, bodyEnd).replace(/\r?\n$/, '')
  if (frontBody.length > 32768) return invalid()
  const doc = parseDocument(frontBody, { schema: 'core', uniqueKeys: true })
  if (doc.errors.length || doc.warnings.length) return invalid()
  const data = doc.toJS({ maxAliasCount: 0 })
  if (
    !data ||
    // Some read-only agy IDs use underscores. Keep the original identifier for invocation.
    !validName(
      builtin && typeof data.name === 'string' ? data.name.replaceAll('_', '-') : data.name
    ) ||
    typeof data.description !== 'string' ||
    !data.description.trim() ||
    data.description.length > 1024
  )
    return invalid()
  if (
    data.compatibility !== undefined &&
    (typeof data.compatibility !== 'string' || data.compatibility.length > 500)
  )
    return invalid()
  for (const key of ['license', 'allowed-tools'])
    if (data[key] !== undefined && typeof data[key] !== 'string') return invalid()
  if (
    data.metadata !== undefined &&
    (!data.metadata ||
      typeof data.metadata !== 'object' ||
      Array.isArray(data.metadata) ||
      Object.values(data.metadata).some((x) => typeof x !== 'string'))
  )
    return invalid()
  return {
    name: data.name,
    description: data.description.trim(),
    modelInvocable: data['disable-model-invocation'] !== true,
    slashInvocable: data['disable-slash-command'] !== true
  }
}
async function stat(path: string): Promise<Stats | null> {
  try {
    const s = await lstat(path)
    if (s.isSymbolicLink()) throw new Error('EXT_LINK')
    return s
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw e
  }
}
async function safeDir(path: string): Promise<boolean> {
  const parent = dirname(path)
  if (parent !== path && !(await safeDir(parent))) return false
  return (await stat(path))?.isDirectory() === true
}
async function fileText(path: string): Promise<string> {
  const meta = await stat(path)
  if (!meta?.isFile() || meta.size > limit || meta.nlink !== 1) return invalid()
  const buf = await readFile(path)
  if (buf.includes(0)) return invalid()
  return new TextDecoder('utf-8', { fatal: true }).decode(buf)
}
async function contents(root: string): Promise<string[]> {
  const files: string[] = []
  let size = 0,
    count = 0
  async function walk(rel: string, depth: number): Promise<void> {
    if (depth > 10) return invalid()
    for (const name of await readdir(join(root, rel))) {
      if (++count > 1024 || /[:\\]/.test(name) || name === '.git' || /^\.env(?:\.|$)/i.test(name))
        return invalid()
      const item = rel ? rel + '/' + name : name
      const s = await stat(join(root, item))
      if (s?.isDirectory()) await walk(item, depth + 1)
      else if (s?.isFile() && s.nlink === 1 && (size += s.size) <= 32 * 1024 * 1024)
        files.push(item)
      else return invalid()
    }
  }
  await walk('', 0)
  return files.sort()
}
type Root = {
  dir: string
  scope: SkillEntry['scope']
  plugin?: string
  enabled: boolean
  shared?: boolean
}
type RecordEntry = { entry: SkillEntry; root: Root; folder: string }
export class Extensions {
  private changing = false
  constructor(private o: Options) {}
  /** Switch the agy Core executable path after a reload. */
  setAgyPath(agy: string): void {
    this.o.agy = agy
  }
  private async roots(cwd: string | null): Promise<Root[]> {
    const roots: Root[] = []
    const add = (dir: string, scope: Scope, shared = false): void => {
      roots.push(
        { dir, scope, shared, enabled: true },
        { dir: join(dirname(dir), 'disabled-skills'), scope, shared, enabled: false }
      )
    }
    const config = join(this.o.home, '.gemini', 'config')
    const cli = join(this.o.home, '.gemini', 'antigravity-cli')
    add(join(config, 'skills'), 'personal')
    add(join(this.o.home, '.agents', 'skills'), 'personal', true)
    add(join(cli, 'skills'), 'personal')
    for (const rel of ['skills', 'contrib/skills'])
      roots.push({ dir: join(cli, 'builtin', rel), scope: 'builtin', enabled: true })
    if (cwd) for (const parent of ['.agents', '.agent']) add(join(cwd, parent, 'skills'), 'project')
    for (const base of [
      join(config, 'plugins'),
      ...(cwd ? [join(cwd, '.agents', 'plugins')] : [])
    ]) {
      if (!(await safeDir(base).catch(() => false))) continue
      for (const plugin of (await readdir(base)).filter(safeName).slice(0, 128))
        roots.push({ dir: join(base, plugin, 'skills'), scope: 'plugin', enabled: true, plugin })
    }
    return roots
  }
  private async list(roots: Root[]): Promise<RecordEntry[]> {
    const rows: RecordEntry[] = []
    for (const root of roots) {
      if (!(await safeDir(root.dir).catch(() => false))) continue
      for (const name of await readdir(root.dir)) {
        if (!validName(name) && !safeName(name)) continue
        const folder = join(root.dir, name)
        const path = join(folder, 'SKILL.md')
        if (
          !(await stat(folder).catch(() => null))?.isDirectory() ||
          !(await stat(path).catch(() => null))?.isFile()
        )
          continue
        const entry: SkillEntry = {
          key: digest(path),
          name,
          description: '',
          path,
          scope: root.scope,
          ...(root.shared ? { shared: true } : {}),
          plugin: root.plugin,
          enabled: root.enabled
        }
        try {
          const info = skillMetadata(await fileText(path), root.scope === 'builtin')
          Object.assign(entry, info)
          // agy bundles can use internal directory names unrelated to the public skill id.
          if (info.name !== name && (root.scope === 'personal' || root.scope === 'project'))
            entry.issue = 'EXT_INVALID'
        } catch {
          entry.issue = 'EXT_INVALID'
        }
        rows.push({ entry, folder, root })
        if (rows.length >= 1024) return rows
      }
    }
    return rows
  }
  // agy can report a link in ~/.gemini/skills while we manage the original
  // in ~/.agents/skills. Read only the link itself. An alias never grants access.
  private async catalog(rows: RecordEntry[]): Promise<SkillEntry[]> {
    const dir = join(this.o.home, '.gemini', 'skills')
    const entries = rows.map((r) => r.entry)
    if (!(await safeDir(dir).catch(() => false))) return entries
    const known = new Map(
      rows
        .filter((r) => r.root.enabled && r.root.scope === 'personal')
        .map((r) => [r.folder.toLowerCase(), r.entry])
    )
    if (!known.size) return entries
    const links = await readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const link of links) {
      if (!link.isSymbolicLink()) continue
      const alias = join(dir, link.name)
      const target = await readlink(alias).catch(() => null)
      if (!target) continue
      const entry = known.get(resolve(dir, target).toLowerCase())
      if (entry) (entry.aliases ??= []).push(join(alias, 'SKILL.md'))
    }
    return entries
  }
  /** Model-facing access is limited to the bundled inventory. Never interpret an id as a path. */
  async builtin(args: Record<string, unknown>): Promise<unknown> {
    const roots = (await this.roots(null)).filter((r) => r.scope === 'builtin')
    const rows = (await this.list(roots)).filter((r) => !r.entry.issue && r.entry.enabled)
    if (args.id === undefined && args.file === undefined)
      return rows.map(({ folder, entry }) => ({
        id: basename(folder),
        name: entry.name,
        description: entry.description,
        manualOnly: entry.modelInvocable === false,
        slashInvocable: entry.slashInvocable !== false,
        internal: entry.slashInvocable === false && entry.name !== 'conversations'
      }))
    const row = rows.find((r) => basename(r.folder) === args.id)
    if (!row) return invalid()
    const file = args.file === undefined ? 'SKILL.md' : args.file
    if (
      typeof file !== 'string' ||
      !/\.(?:md|txt|json|yaml|yml|py|js|ts|mjs|css|html)$/i.test(file)
    )
      return invalid()
    const files = await contents(row.folder)
    if (!files.includes(file) || !(await safeDir(dirname(join(row.folder, file))))) return invalid()
    return { path: join(row.folder, file), files, text: await fileText(join(row.folder, file)) }
  }
  async execute(
    a: ExtensionAction,
    agent?: { valid: () => boolean; source?: string; origin?: string }
  ): Promise<ExtensionResult> {
    if (!a || typeof a !== 'object' || a.kind === 'reload') return invalid()
    const readOnly = a.kind === 'read' || a.kind === 'catalog'
    if (!readOnly && this.changing) throw new Error('EXT_BUSY')
    if (!readOnly) this.changing = true
    try {
      const project = a.sessionId ? this.o.project(a.sessionId) : null
      if (a.sessionId && project === null) return invalid()
      if (a.kind === 'plugin') return await this.plugin(a.op, a.target, agent?.valid)
      const roots = await this.roots(project)
      if (a.kind === 'create' || a.kind === 'importSkill') {
        const scope = a.scope
        if (scope !== 'personal' && scope !== 'project') return invalid()
        const root = roots.find((r) => r.scope === scope && r.enabled)
        if (!root) return invalid()
        const source = a.kind === 'importSkill' ? (agent?.source ?? (await this.o.pick())) : null
        if (a.kind === 'importSkill' && !source) return { cancelled: true }
        if (source && (!isAbsolute(source) || !(await safeDir(source)))) return invalid()
        const text = a.kind === 'create' ? a.text : await fileText(join(source!, 'SKILL.md'))
        const meta = skillMetadata(text)
        if (source && basename(source) !== meta.name) return invalid()
        const target = join(root.dir, meta.name)
        await safeDir(root.dir)
        if (await stat(target)) throw new Error('EXT_EXISTS')
        const files = source ? await contents(source) : []
        if (
          !(await this.o.confirm(
            a.kind,
            [
              agent?.origin ?? source,
              target,
              meta.description,
              ...files.slice(0, 12),
              agent && text.slice(0, 1600)
            ]
              .filter(Boolean)
              .join('\n')
          ))
        )
          return { cancelled: true }
        if (agent && !agent.valid()) return { cancelled: true }
        await safeDir(root.dir)
        await mkdir(root.dir, { recursive: true })
        if (!(await safeDir(root.dir)) || (await stat(target))) return invalid()
        const temp = join(root.dir, '.stage-' + randomUUID())
        await mkdir(temp)
        try {
          if (source)
            for (const rel of files) {
              const from = join(source, rel)
              if (!(await safeDir(dirname(from))) || !(await stat(from))?.isFile()) return invalid()
              await mkdir(dirname(join(temp, rel)), { recursive: true })
              await copyFile(from, join(temp, rel))
            }
          await writeFile(join(temp, 'SKILL.md'), text, 'utf8')
          if (agent && !agent.valid()) return { cancelled: true }
          await rename(temp, target)
        } finally {
          await rm(temp, { recursive: true, force: true })
        }
        return {}
      }
      const rows = await this.list(roots)
      if (a.kind === 'catalog') return { skills: await this.catalog(rows) }
      const row = rows.find((r) => r.entry.key === a.key)
      if (!row) return invalid()
      const { folder, entry, root } = row
      if (a.kind === 'read') {
        if (agent && (a.file || !(await this.o.confirm('readSkill', entry.path)) || !agent.valid()))
          return { cancelled: true }
        const files = await contents(folder)
        const file = a.file ?? 'SKILL.md'
        if (!files.includes(file)) return invalid()
        const text = await fileText(join(folder, file))
        return { detail: { text, revision: digest(text), files } }
      }
      if (root.shared) throw new Error('EXT_READ_ONLY')
      if (root.scope === 'plugin' || root.scope === 'builtin') return invalid()
      if (!['edit', 'toggle', 'remove'].includes(a.kind)) return invalid()
      if (a.kind === 'edit' && skillMetadata(a.text).name !== basename(folder)) return invalid()
      const target =
        agent && a.kind === 'edit' ? entry.path + '\n\n' + a.text.slice(0, 1600) : entry.path
      if (!(await this.o.confirm(a.kind, target)) || (agent && !agent.valid()))
        return { cancelled: true }
      if (!(await safeDir(folder))) return invalid()
      if (a.kind === 'edit') {
        if (digest(await fileText(entry.path)) !== a.revision) throw new Error('EXT_STALE')
        const tmp = join(folder, '.edit-' + randomUUID())
        try {
          await writeFile(tmp, a.text, { flag: 'wx', encoding: 'utf8' })
          await rename(tmp, entry.path)
        } finally {
          await rm(tmp, { force: true })
        }
      } else if (a.kind === 'toggle') {
        if (!entry.enabled && entry.issue) return invalid()
        const dest = join(dirname(root.dir), root.enabled ? 'disabled-skills' : 'skills')
        await safeDir(dest)
        await mkdir(dest, { recursive: true })
        const path = join(dest, basename(folder))
        if (await stat(path)) throw new Error('EXT_EXISTS')
        await rename(folder, path)
      } else await this.o.trash(folder)
      return {}
    } catch (e) {
      if (
        e instanceof Error &&
        (/^EXT_[A-Z_]+$/.test(e.message) || PLUGIN_REVIEW_ERROR.test(e.message))
      )
        throw e
      throw new Error('EXT_INVALID', { cause: e })
    } finally {
      if (!readOnly) this.changing = false
    }
  }
  private async plugin(
    op: PluginOperation,
    target: string,
    valid?: () => boolean
  ): Promise<ExtensionResult> {
    if (
      !['enable', 'disable', 'uninstall', 'install', 'import', 'validate'].includes(op) ||
      typeof target !== 'string' ||
      !target.trim() ||
      target !== target.trim() ||
      target.length > 2048 ||
      /^-|[\p{Cc}\p{Cf}]/u.test(target)
    )
      return invalid()
    const run =
      this.o.run ??
      (async (args: string[], cwd: string) =>
        (
          await promisify(execFile)(this.o.agy, args, {
            cwd,
            windowsHide: true,
            timeout: 90000,
            maxBuffer: 2 * 1024 * 1024,
            encoding: 'utf8'
          })
        ).stdout)
    if (['enable', 'disable', 'uninstall'].includes(op)) {
      if (!safeName(target)) return invalid()
      const list = JSON.parse(await run(['plugin', 'list', '--json'], this.o.cwd))
      if (!Array.isArray(list) || !list.some((x) => x?.name === target)) return invalid()
    } else if (op === 'import') {
      if (!['gemini', 'claude'].includes(target) && !isAbsolute(target)) return invalid()
    } else if (
      !isAbsolute(target) &&
      !/^[\w.-]+(?:@[\w.-]+)?$/.test(target) &&
      !/^https:\/\/[^\s@?#\\]+$/i.test(target)
    )
      return invalid()
    if (!(await this.o.confirm('plugin.' + op, target)) || (valid && !valid()))
      return { cancelled: true }
    try {
      if (
        op === 'validate' ||
        (op === 'install' && (isAbsolute(target) || /^https:\/\//i.test(target)))
      ) {
        const report = JSON.parse(await run(['plugin', 'validate', target, '--json'], this.o.cwd))
        if (
          report.errors?.length ||
          report.valid === false ||
          report.findings?.some((item: { severity: string }) => item.severity === 'error')
        )
          throw formatPluginError(
            JSON.stringify({ errors: report.errors, findings: report.findings }),
            target
          )
        if (op === 'validate')
          return { summary: JSON.stringify(report.components ?? { valid: true }).slice(0, 800) }
      }
      if (valid && !valid()) return { cancelled: true }
      await run(['plugin', op, target], this.o.cwd)
      return {}
    } catch (e) {
      throw formatPluginError(e, target)
    }
  }
}
