import { open, realpath, stat } from 'node:fs/promises'
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { FilePreview } from '../shared/ipc-contract'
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
const DENIED: FilePreview = { kind: 'error', reason: 'denied' }
const UNSUPPORTED: FilePreview = { kind: 'error', reason: 'unsupported' }
const TOO_LARGE: FilePreview = { kind: 'error', reason: 'tooLarge' }

function inside(root: string, file: string): boolean {
  const rel = relative(root, file)
  return !!rel && !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)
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

/** A null cwd means the session isn't loaded. A loaded conversation can have no workspace. */
export async function previewFile(
  cwd: string | null | undefined,
  input: unknown,
  session?: PreviewSession
): Promise<FilePreview> {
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
    const ext = extname(target).toLowerCase()
    const mime = IMAGE_TYPES.get(ext)
    const document = ext === '.pdf' || isOfficeFile(ext)
    const limit = document ? DOCUMENT_LIMIT : (mime ? 5 : 1) * 1024 * 1024
    const info = await stat(target)
    if (!info.isFile()) return UNSUPPORTED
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
