import { randomUUID, createHash } from 'node:crypto'
import { unlink, rename } from 'node:fs/promises'
import type { Stats } from 'node:fs'
import { open, readdir, realpath, stat } from 'node:fs/promises'
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { EditorFile } from '../shared/dev-workspace'
import type { FilePreview, PreviewEntry, PreviewPathInfo } from '../shared/ipc-contract'
import { normalizeAgyPath } from '../shared/paths'
import { DOCUMENT_LIMIT, isOfficeFile, previewDocument } from './document-preview'
import { isSensitivePath } from './sensitive-paths'

const IMAGE_TYPES = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.gif', 'image/gif'],
  ['.bmp', 'image/bmp']
])
const DENIED = { kind: 'error', reason: 'denied' } as const
const UNSUPPORTED = { kind: 'error', reason: 'unsupported' } as const
const TOO_LARGE: FilePreview = { kind: 'error', reason: 'tooLarge' }

function inside(root: string, file: string): boolean {
  const rel = relative(root, file)
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)
}

interface PreviewSession {
  id: string
  home: string
}

// agy keeps generated files outside the working tree. Never take a root from a message link.
function artifactRoot(file: string, session?: PreviewSession): string | undefined {
  if (!session || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(session.id)) return
  for (const product of ['antigravity-cli', 'antigravity']) {
    const root = join(session.home, '.gemini', product, 'brain', session.id)
    if (inside(root, file)) return root
  }
  return
}

function allowed(root: string, file: string, artifact: boolean): boolean {
  if (!inside(root, file)) return false
  if (!artifact) return !isSensitivePath(file, root)
  // Exempt only the known .gemini prefix, never hidden internals such as .system_generated.
  const child = relative(root, file)
  return !child.split(sep).some((part) => part.startsWith('.')) && !isSensitivePath(child, null)
}

type CheckedPath =
  | { kind: 'directory'; path: string; root: string; artifact: boolean }
  | { kind: 'file'; path: string; info: Stats }
  | Extract<PreviewPathInfo, { kind: 'error' }>

/** A null cwd means the session isn't loaded. A loaded conversation can have no workspace. */
async function checkPath(
  cwd: string | null | undefined,
  input: unknown,
  session?: PreviewSession
): Promise<CheckedPath> {
  if (cwd == null || typeof input !== 'string' || !input) return DENIED
  const path = normalizeAgyPath(input)
  // Reject network/device paths, Windows alternate streams and device names before touching disk.
  if (
    /^[\\/]{2}/.test(path) ||
    /[\0:]/.test(path.replace(/^[a-z]:[\\/]/i, '')) ||
    /(?:^|[\\/])(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|[\\/]|$)/i.test(path)
  )
    return DENIED
  const workspace = isAbsolute(cwd) ? normalizeAgyPath(cwd) : undefined
  if (!workspace && !isAbsolute(path)) return DENIED
  const file = resolve(workspace ?? '', path)
  const artifact = artifactRoot(file, session)
  const base = artifact ?? workspace
  if (!base || !allowed(base, file, !!artifact)) return DENIED
  try {
    const [root, target] = await Promise.all([realpath(base), realpath(file)])
    // Even the session directory itself can be a junction pointing into another conversation.
    if (artifact && relative(artifact, root) !== '') return DENIED
    if (!allowed(root, target, !!artifact)) return DENIED
    const info = await stat(target)
    if (info.isDirectory()) return { kind: 'directory', path: target, root, artifact: !!artifact }
    if (relative(root, target) === '') return DENIED
    if (!info.isFile()) return UNSUPPORTED
    return { kind: 'file', path: target, info }
  } catch {
    return { kind: 'error', reason: 'unavailable' }
  }
}

export async function previewPathInfo(
  cwd: string | null | undefined,
  input: unknown,
  session?: PreviewSession
): Promise<PreviewPathInfo> {
  const result = await checkPath(cwd, input, session)
  if (result.kind === 'error') return result
  return { kind: result.kind, path: result.path }
}

/** Revalidate on action. Never pass a file (including executables) to shell.openPath. */
export async function explorePath(
  shell: { openPath(path: string): Promise<string>; showItemInFolder(path: string): void },
  cwd: string | null | undefined,
  input: unknown,
  session?: PreviewSession
): Promise<void> {
  const result = await checkPath(cwd, input, session)
  if (result.kind === 'error') throw new Error(result.reason)
  if (result.kind === 'file') return shell.showItemInFolder(result.path)
  // Retain the directory separator even if another process replaces the target with a file.
  const error = await shell.openPath(join(result.path, sep))
  if (error) throw new Error('Failed to open directory')
}

export async function previewFile(
  cwd: string | null | undefined,
  input: unknown,
  session?: PreviewSession
): Promise<FilePreview> {
  const result = await checkPath(cwd, input, session)
  if (result.kind === 'error') return result
  try {
    if (result.kind === 'directory') {
      const { path, root, artifact } = result
      const children = await readdir(path, { withFileTypes: true })
      if ((await realpath(path)) !== path) return DENIED
      const entries: PreviewEntry[] = []
      for (const entry of children) {
        // List one level only. Do not follow symlinks or junctions while enumerating.
        if (!entry.isFile() && !entry.isDirectory()) continue
        const child = join(path, entry.name)
        if (!allowed(root, child, artifact)) continue
        entries.push({ kind: entry.isDirectory() ? 'directory' : 'file', path: child })
      }
      const order = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
      entries.sort((a, b) =>
        a.kind === b.kind ? order.compare(a.path, b.path) : a.kind === 'directory' ? -1 : 1
      )
      const parent = relative(root, path) === '' ? null : dirname(path)
      return { kind: 'directory', path, parent, entries }
    }
    const { path: target, info } = result
    const ext = extname(target).toLowerCase()
    const mime = IMAGE_TYPES.get(ext)
    const document = ext === '.pdf' || isOfficeFile(ext)
    const limit = document ? DOCUMENT_LIMIT : (mime ? 5 : 1) * 1024 * 1024
    if (info.size > limit) return TOO_LARGE
    const handle = await open(target, 'r')
    try {
      // Bound the actual read even if the file grows between stat and open.
      const opened = await handle.stat()
      if (
        !opened.isFile() ||
        opened.ino !== info.ino ||
        opened.dev !== info.dev ||
        (await realpath(target)) !== target
      )
        return DENIED
      if (opened.size > limit) return TOO_LARGE
      const bytes = Buffer.alloc(opened.size)
      let offset = 0
      while (offset < bytes.length) {
        const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset)
        if (!bytesRead) break
        offset += bytesRead
      }
      const data = bytes.subarray(0, offset)
      if (document) return previewDocument(ext, data)
      if (mime) return { kind: 'image', url: 'data:' + mime + ';base64,' + data.toString('base64') }
      if (data.includes(0)) return UNSUPPORTED
      let text: string
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(data)
      } catch {
        return UNSUPPORTED
      }
      return { kind: ['.md', '.markdown'].includes(ext) ? 'markdown' : 'text', text }
    } finally {
      await handle.close()
    }
  } catch {
    return { kind: 'error', reason: 'unavailable' }
  }
}

// Serialize saves in the host. Never overwrite a concurrently edited revision.
const writing = new Set<string>()
export async function editText(
  cwd: string,
  path: string,
  save?: { revision: string; text: string }
): Promise<EditorFile> {
  const checked = await checkPath(cwd, path)
  if (
    checked.kind !== 'file' ||
    checked.info.nlink !== 1 ||
    checked.info.size > 1048576 ||
    /(?:^|[\\/])(?:\.mcp\.json|\.claude|\.agy|\.agents|\.vscode|\.github|\.git|\.gemini|\.env(?:\..*)?)(?:[\\/]|$)/i.test(
      checked.path
    ) ||
    /:[^\\/]/.test(checked.path.slice(2))
  )
    throw Error('DEV_READONLY')
  const file = checked.path
  const read = async (): Promise<Buffer> => {
    const h = await open(file, 'r')
    try {
      const st = await h.stat()
      if (
        !st.isFile() ||
        st.ino !== checked.info.ino ||
        st.dev !== checked.info.dev ||
        st.nlink !== 1 ||
        st.size > 1048576 ||
        (await realpath(file)) !== file
      )
        throw Error('DEV_CONFLICT')
      const bytes = Buffer.alloc(st.size)
      if ((await h.read(bytes, 0, bytes.length, 0)).bytesRead !== st.size || bytes.includes(0))
        throw Error('DEV_READONLY')
      return bytes
    } finally {
      await h.close()
    }
  }
  const hash = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')
  const bytes = await read()
  const original = new TextDecoder('utf8', { fatal: true }).decode(bytes)
  if (!save) return { path: file, text: original, revision: hash(bytes) }
  if (
    typeof save.text !== 'string' ||
    save.text.includes('\0') ||
    Buffer.byteLength(save.text) > 1048576 ||
    hash(bytes) !== save.revision ||
    writing.has(file)
  )
    throw Error('DEV_CONFLICT')
  const text = original.includes('\r\n') ? save.text.replace(/\r?\n/g, '\r\n') : save.text
  const data = Buffer.from(
    (bytes.subarray(0, 3).toString('hex') === 'efbbbf' ? '\ufeff' : '') + text
  )
  if (data.length > 1048576) throw Error('DEV_READONLY')
  const temp = join(dirname(file), '.agy-edit-' + randomUUID())
  writing.add(file)
  let created = false
  try {
    const h = await open(temp, 'wx', checked.info.mode)
    created = true
    try {
      await h.writeFile(data)
      await h.sync()
    } finally {
      await h.close()
    }
    if (hash(await read()) !== save.revision) throw Error('DEV_CONFLICT')
    await rename(temp, file)
    created = false
    return { path: file, text, revision: hash(data) }
  } finally {
    writing.delete(file)
    if (created) await unlink(temp).catch(() => {})
  }
}
