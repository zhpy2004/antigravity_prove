import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Attachment, PromptBlock } from '../shared/types'

const EXT: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/bmp': '.bmp'
}

/**
 * Saves pasted bytes (e.g. a screenshot) under a fresh name in `dir`, so a queued message can
 * refer to it by path instead of carrying the data in queue.json.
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
  return mimeType.startsWith('image/')
    ? { kind: 'image', path, name, mimeType }
    : { kind: 'file', path, name }
}

/**
 * The ACP prompt for a message: its text, images inline (base64), other files as links that
 * agy reads itself. Attachments that no longer exist are left out and named in `missing`.
 */
export function toPromptBlocks(
  text: string,
  attachments: Attachment[] = [],
  read: (path: string) => Buffer = (p) => readFileSync(p)
): { blocks: PromptBlock[]; missing: string[] } {
  const blocks: PromptBlock[] = text ? [{ type: 'text', text }] : []
  const missing: string[] = []
  for (const a of attachments) {
    if (a.kind === 'image') {
      try {
        blocks.push({ type: 'image', data: read(a.path).toString('base64'), mimeType: a.mimeType })
      } catch {
        missing.push(a.name)
      }
    } else if (existsSync(a.path)) {
      blocks.push({ type: 'resource_link', uri: pathToFileURL(a.path).href, name: a.name })
    } else {
      missing.push(a.name)
    }
  }
  return { blocks, missing }
}
