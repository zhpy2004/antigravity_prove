import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { MAX_INLINE_AUDIO_BYTES } from '../shared/attachments'
import type { Attachment, PromptBlock } from '../shared/types'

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
  mkdirSync(dir, { recursive: true })
  const ext = EXT[mimeType] ?? (extname(name) || '.bin')
  const path = join(dir, `${randomUUID()}${ext}`)
  writeFileSync(path, Buffer.from(base64, 'base64'))
  if (mimeType.startsWith('image/')) return { kind: 'image', path, name, mimeType }
  if (mimeType.startsWith('audio/')) return { kind: 'audio', path, name, mimeType }
  return { kind: 'file', path, name }
}

/**
 * The ACP prompt for a message: its text, images inline (base64), bounded regular audio files
 * inline when supported (otherwise resource links), and other files as links that agy reads itself.
 * Attachments that no longer exist are left out and named in `missing`.
 */
export function toPromptBlocks(
  text: string,
  attachments: Attachment[] = [],
  read: (path: string) => Buffer = (p) => readFileSync(p),
  opts: { audioAllowed?: boolean; maxAudioBytes?: number } = {}
): { blocks: PromptBlock[]; missing: string[] } {
  const blocks: PromptBlock[] = text ? [{ type: 'text', text }] : []
  const missing: string[] = []
  const maxAudioBytes = opts.maxAudioBytes ?? MAX_INLINE_AUDIO_BYTES
  for (const a of attachments) {
    if (a.kind === 'image') {
      try {
        blocks.push({ type: 'image', data: read(a.path).toString('base64'), mimeType: a.mimeType })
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
          const bytes = read(a.path)
          if (bytes.byteLength <= maxAudioBytes) {
            blocks.push({ type: 'audio', data: bytes.toString('base64'), mimeType: a.mimeType })
            continue
          }
        } catch {
          missing.push(a.name)
          continue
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
