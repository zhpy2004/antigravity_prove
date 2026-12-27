import { randomUUID } from 'node:crypto'
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  realpathSync,
  writeFileSync
} from 'node:fs'
import { extname, isAbsolute, join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { MAX_INLINE_AUDIO_BYTES } from '../shared/attachments'
import type { Attachment, PromptBlock } from '../shared/types'

const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024

const EXT: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/bmp': '.bmp',
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/mp4': '.m4a',
  'audio/x-m4a': '.m4a',
  'audio/aac': '.aac',
  'audio/ogg': '.ogg',
  'audio/opus': '.opus',
  'audio/flac': '.flac'
}

const SAFE_FILE_EXTS = new Set([
  '.txt',
  '.md',
  '.json',
  '.csv',
  '.pdf',
  '.log',
  '.xml',
  '.yaml',
  '.yml'
])

export function normalizeMime(mimeType: string): string {
  return mimeType.split(';', 1)[0].trim().toLowerCase()
}

export function isAllowedInlineMime(kind: 'image' | 'audio', mimeType: string): boolean {
  const base = normalizeMime(mimeType)
  return base.startsWith(`${kind}/`) && Object.hasOwn(EXT, base)
}

function isInsideDir(baseDir: string, target: string): boolean {
  const rel = relative(baseDir, target)
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

function assertContainedIfStored(path: string, attachmentsDir?: string): void {
  if (!attachmentsDir) return
  const resolvedBase = resolve(attachmentsDir)
  const resolvedTarget = resolve(path)
  if (!isInsideDir(resolvedBase, resolvedTarget)) return
  const realBase = realpathSync(resolvedBase)
  const realTarget = realpathSync(resolvedTarget)
  if (!isInsideDir(realBase, realTarget)) throw new Error('ATTACHMENT_ESCAPED')
}

function readRegularFileBounded(path: string, maxBytes: number, attachmentsDir?: string): Buffer {
  const meta = lstatSync(path)
  if (meta.isSymbolicLink() || !meta.isFile() || meta.nlink !== 1 || meta.size > maxBytes) {
    throw new Error('ATTACHMENT_UNSAFE')
  }
  assertContainedIfStored(path, attachmentsDir)
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)
  const fd = openSync(path, flags)
  try {
    const fmeta = fstatSync(fd)
    if (
      !fmeta.isFile() ||
      fmeta.nlink !== 1 ||
      fmeta.ino !== meta.ino ||
      fmeta.dev !== meta.dev ||
      fmeta.size > maxBytes
    ) {
      throw new Error('ATTACHMENT_UNSAFE')
    }
    const buf = Buffer.allocUnsafe(Math.min(fmeta.size, maxBytes) + 1)
    let offset = 0
    while (offset < buf.length) {
      const n = readSync(fd, buf, offset, buf.length - offset, null)
      if (n === 0) break
      offset += n
    }
    if (offset > maxBytes) throw new Error('ATTACHMENT_TOO_LARGE')
    return buf.subarray(0, offset)
  } finally {
    closeSync(fd)
  }
}

/**
 * Saves pasted bytes (e.g. a screenshot or audio clip) under a fresh name in `dir`, so a queued
 * message can refer to it by path instead of carrying the data in queue.json.
 */
export function saveAttachment(
  dir: string,
  name: string,
  mimeType: string,
  base64: string
): Attachment {
  const baseMime = normalizeMime(mimeType)
  if (base64.length > MAX_ATTACHMENT_BYTES * 2) throw new Error('ATTACHMENT_TOO_LARGE')
  const isImage = baseMime.startsWith('image/')
  const isAudio = baseMime.startsWith('audio/')
  let ext: string
  if (Object.hasOwn(EXT, baseMime)) {
    ext = EXT[baseMime]
  } else if (isImage || isAudio) {
    throw new Error('ATTACHMENT_MIME_UNSUPPORTED')
  } else {
    const rawExt = extname(name).toLowerCase()
    ext = SAFE_FILE_EXTS.has(rawExt) ? rawExt : '.bin'
  }
  const bytes = Buffer.from(base64, 'base64')
  if (bytes.byteLength > MAX_ATTACHMENT_BYTES) throw new Error('ATTACHMENT_TOO_LARGE')
  mkdirSync(dir, { recursive: true })
  const path = join(dir, `${randomUUID()}${ext}`)
  writeFileSync(path, bytes)
  if (isImage) return { kind: 'image', path, name, mimeType: baseMime }
  if (isAudio) return { kind: 'audio', path, name, mimeType: baseMime }
  return { kind: 'file', path, name }
}

/**
 * The ACP prompt for a message: its text, bounded regular images inline (base64), bounded regular
 * audio files inline when supported (otherwise resource links), and other files as links that agy
 * reads itself. Attachments that no longer exist are left out and named in `missing`.
 */
export function toPromptBlocks(
  text: string,
  attachments: Attachment[] = [],
  read?: (path: string) => Buffer,
  opts: { audioAllowed?: boolean; maxAudioBytes?: number; attachmentsDir?: string } = {}
): { blocks: PromptBlock[]; missing: string[] } {
  const blocks: PromptBlock[] = text ? [{ type: 'text', text }] : []
  const missing: string[] = []
  const maxAudioBytes = opts.maxAudioBytes ?? MAX_INLINE_AUDIO_BYTES
  for (const a of attachments) {
    if (a.kind === 'image') {
      try {
        let bytes: Buffer
        if (read) {
          const stat = lstatSync(a.path)
          if (
            stat.isSymbolicLink() ||
            !stat.isFile() ||
            stat.nlink !== 1 ||
            stat.size > MAX_ATTACHMENT_BYTES
          ) {
            missing.push(a.name)
            continue
          }
          assertContainedIfStored(a.path, opts.attachmentsDir)
          bytes = read(a.path)
          if (bytes.byteLength > MAX_ATTACHMENT_BYTES) {
            missing.push(a.name)
            continue
          }
        } else {
          bytes = readRegularFileBounded(a.path, MAX_ATTACHMENT_BYTES, opts.attachmentsDir)
        }
        blocks.push({ type: 'image', data: bytes.toString('base64'), mimeType: a.mimeType })
      } catch {
        missing.push(a.name)
      }
    } else if (a.kind === 'audio') {
      let stat: ReturnType<typeof lstatSync>
      try {
        stat = lstatSync(a.path)
      } catch {
        missing.push(a.name)
        continue
      }
      const canInline =
        opts.audioAllowed === true &&
        !stat.isSymbolicLink() &&
        stat.isFile() &&
        stat.nlink === 1 &&
        stat.size <= maxAudioBytes
      if (canInline) {
        try {
          let bytes: Buffer
          if (read) {
            assertContainedIfStored(a.path, opts.attachmentsDir)
            bytes = read(a.path)
          } else {
            bytes = readRegularFileBounded(a.path, maxAudioBytes, opts.attachmentsDir)
          }
          if (bytes.byteLength <= maxAudioBytes) {
            blocks.push({ type: 'audio', data: bytes.toString('base64'), mimeType: a.mimeType })
            continue
          }
        } catch (e) {
          const code = (e as NodeJS.ErrnoException)?.code
          if (code === 'ENOENT') {
            missing.push(a.name)
            continue
          }
        }
      }
      blocks.push({ type: 'resource_link', uri: pathToFileURL(a.path).href, name: a.name })
    } else if (existsSync(a.path)) {
      blocks.push({ type: 'resource_link', uri: pathToFileURL(a.path).href, name: a.name })
    } else {
      missing.push(a.name)
    }
  }
  return { blocks, missing }
}
