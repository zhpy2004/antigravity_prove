import type { AcpToolCall, ToolImage } from '../shared/types'
import { maskText } from './mcp-mask'

// One budget per loaded transcript, including session/load replay. Count encoded
// characters because that is what crosses IPC and stays in the renderer store.
export interface ResultBudget {
  text: number
  image: number
  count: number
}
export const resultBudget = (): ResultBudget => ({
  text: 4 * 1024 * 1024,
  image: 16 * 1024 * 1024,
  count: 24
})

function validSize(w: number, h: number): boolean {
  return w > 0 && h > 0 && w <= 16384 && h <= 16384 && w * h <= 12_000_000
}

// Check dimensions before asking Chromium to decode an untrusted screenshot.
function validImage({ data, mimeType }: ToolImage): boolean {
  if (mimeType !== 'image/png' && mimeType !== 'image/jpeg') return false
  if (data.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return false
  const b = Buffer.from(data, 'base64')
  if (mimeType === 'image/png')
    return (
      b.length >= 33 &&
      b.toString('hex', 0, 8) === '89504e470d0a1a0a' &&
      b.toString('ascii', 12, 16) === 'IHDR' &&
      validSize(b.readUInt32BE(16), b.readUInt32BE(20))
    )
  if (b.length < 4 || b.readUInt16BE() !== 0xffd8) return false
  for (let pos = 2; pos + 9 < b.length;) {
    if (b[pos++] !== 0xff) break
    const marker = b[pos++]
    const length = b.readUInt16BE(pos)
    if (length < 2 || pos + length > b.length) break
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2)
      return length >= 8 && validSize(b.readUInt16BE(pos + 5), b.readUInt16BE(pos + 3))
    if (marker === 0xda || marker === 0xd9) break
    pos += length
  }
  return false
}

/** Whitelist result fields. Never forward raw blobs, arbitrary URLs as images or nested metadata. */
export function mcpResult(tc: AcpToolCall, budget = resultBudget()): Partial<AcpToolCall> {
  const result: Partial<AcpToolCall> = {}
  let remaining = Math.min(256 * 1024, budget.text)
  const take = (s: string): string => {
    const part = s.slice(0, remaining)
    if (part.length < s.length) result.outputTruncated = true
    remaining -= part.length
    budget.text -= part.length
    return part
  }
  const blocks: NonNullable<AcpToolCall['content']> = []
  const raw = tc.rawOutput?.output
  const exit = tc.rawOutput?.exit_code
  let text = typeof raw === 'string' ? take(raw) : ''
  let images = 0
  const content = Array.isArray(tc.content) ? tc.content : []
  if (content.length > 1024) result.outputTruncated = true
  for (const entry of content.slice(0, 1024)) {
    const c = entry?.type === 'content' ? entry.content : entry
    if (c?.type === 'image') {
      if (
        images >= 4 ||
        !budget.count ||
        typeof c.data !== 'string' ||
        c.data.length > Math.min(4 * 1024 * 1024, budget.image) ||
        !validImage(c)
      ) {
        result.imagesOmitted = true
        continue
      }
      budget.image -= c.data.length
      budget.count--
      images++
      blocks.push({ type: 'image', mimeType: c.mimeType, data: c.data })
    } else if (c?.type === 'text' && typeof c.text === 'string' && !raw) {
      text += take(c.text)
    } else if (c?.type === 'resource_link' && typeof c.uri === 'string') {
      text += take('\n') + take(c.uri) + take('\n')
    } else if (c?.type === 'diff' && typeof c.path === 'string' && typeof c.newText === 'string') {
      const old = typeof c.oldText === 'string' ? c.oldText : undefined
      // A partial diff would falsely represent edits. Omit it as a unit.
      if (c.path.length + (old?.length ?? 0) + c.newText.length > remaining) {
        result.outputTruncated = true
        continue
      }
      blocks.push({
        type: 'diff',
        path: maskText(take(c.path)),
        newText: maskText(take(c.newText)),
        ...(old !== undefined && { oldText: maskText(take(old)) })
      })
    }
  }
  if (Array.isArray(tc.locations)) {
    result.locations = tc.locations
      .slice(0, 32)
      .flatMap((l) =>
        typeof l?.path === 'string' ? [{ path: maskText(l.path.slice(0, 2048)) }] : []
      )
  }
  if (blocks.length) result.content = blocks
  if (text || typeof raw === 'string' || typeof exit === 'number') {
    result.rawOutput = {}
    if (text || typeof raw === 'string') result.rawOutput.output = maskText(text)
    if (typeof exit === 'number') result.rawOutput.exit_code = exit
  }
  return result
}
