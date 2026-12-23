// Pure top-level Markdown block splitter for streaming replies.
// Completed blocks stay immutable so Markdown parsing and Prism highlighting run once per block.

export interface MarkdownBlockSplit {
  completed: string[]
  tail: string
}

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})(.*)$/
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/
const LIST_MARKER = /^ {0,3}(?:[-+*]|\d{1,9}[.)])(?:[ \t]+|$)/
const REF_DEF = /^ {0,3}\[[^\]]+\]:\s/
const BLANK = /^[ \t]*$/

function stripCr(line: string): string {
  return line.endsWith('\r') ? line.slice(0, -1) : line
}

function matchFenceOpen(line: string): { char: '`' | '~'; length: number } | null {
  const m = FENCE_OPEN.exec(line)
  if (!m) return null
  const char = m[1][0] as '`' | '~'
  if (char === '`' && m[2].includes('`')) return null
  return { char, length: m[1].length }
}

function isFenceClose(line: string, fence: { char: '`' | '~'; length: number }): boolean {
  const m = FENCE_CLOSE.exec(line)
  return !!m && m[1][0] === fence.char && m[1].length >= fence.length
}

/**
 * Split streaming Markdown into finalized top-level blocks and a live trailing block.
 * - Never splits inside an unclosed backtick or tilde fenced code block.
 * - Keeps loose lists (blank lines between items or indented continuations) intact.
 * - Falls back to keeping everything in `tail` when reference-link definitions appear.
 */
export function splitMarkdownBlocks(source: string): MarkdownBlockSplit {
  if (!source) return { completed: [], tail: '' }
  const lines = source.split('\n')

  // First pass: abort splitting if any non-fenced reference-link definition exists.
  let scanFence: { char: '`' | '~'; length: number } | null = null
  for (const raw of lines) {
    const line = stripCr(raw)
    if (scanFence) {
      if (isFenceClose(line, scanFence)) scanFence = null
      continue
    }
    const opened = matchFenceOpen(line)
    if (opened) {
      scanFence = opened
      continue
    }
    if (REF_DEF.test(line)) return { completed: [], tail: source }
  }

  const completed: string[] = []
  let fence: { char: '`' | '~'; length: number } | null = null
  let blockStart = 0
  let lastNonBlank = -1
  let hasContent = false
  let inList = false
  let sawBlank = false

  for (let i = 0; i < lines.length; i++) {
    const line = stripCr(lines[i])
    if (fence) {
      if (isFenceClose(line, fence)) fence = null
      lastNonBlank = i
      hasContent = true
      continue
    }
    if (BLANK.test(line)) {
      if (hasContent) sawBlank = true
      continue
    }
    if (sawBlank && hasContent) {
      const continuesList = inList && (LIST_MARKER.test(line) || /^(?: {2,}|\t)/.test(line))
      if (!continuesList) {
        completed.push(lines.slice(blockStart, lastNonBlank + 1).join('\n'))
        blockStart = i
        inList = LIST_MARKER.test(line)
      }
      sawBlank = false
    } else if (!hasContent) {
      blockStart = i
      inList = LIST_MARKER.test(line)
      hasContent = true
    }
    const opened = matchFenceOpen(line)
    if (opened) fence = opened
    lastNonBlank = i
  }

  return { completed, tail: lines.slice(blockStart).join('\n') }
}
