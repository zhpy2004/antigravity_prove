import { fileUrlToPath, normalizeAgyPath } from '../shared/paths'
import type { AcpToolCall } from '../shared/types'

/**
 * agy 1.5.24+ asks before reading or writing these in default / accept-edits / auto mode, and an
 * approval it gets that way covers that one call only. The host must not widen it: a request
 * that touches one of them never goes into (or is let through by) the session allowlist.
 *
 * Matching is by path segment, case-insensitive: `.git`, `.vscode`, `.gemini` (agy's own folder,
 * `~/.gemini`; any folder of that name counts, so it holds without knowing the home folder),
 * `.env` and `.env.*` files.
 */
const SENSITIVE_DIRS = new Set(['.git', '.vscode', '.gemini'])

function isSensitiveSegment(seg: string): boolean {
  return SENSITIVE_DIRS.has(seg) || seg === '.env' || seg.startsWith('.env.')
}

/**
 * Windows reads `.env.`, `.env ` and `.env::$DATA` as `.env`: drop trailing dots and spaces, and
 * an alternate-stream suffix (a drive's `C:` is the only other colon and is never sensitive).
 */
function canonicalSegment(seg: string): string {
  const colon = seg.indexOf(':')
  const name = colon >= 0 ? seg.slice(0, colon) : seg
  return name.replace(/[. ]+$/, (m) => (m.length === name.length ? m : '')).toLowerCase()
}

function segments(p: string): string[] {
  return p.split(/[\\/]+/).filter((s) => s.length > 0)
}

function isAbsolute(p: string): boolean {
  return /^[a-zA-Z]:[\\/]/.test(p) || /^[\\/]/.test(p)
}

/** `.` and `..` resolved lexically; `..` above the root is dropped. */
function collapse(segs: string[]): string[] {
  const out: string[] = []
  for (const s of segs) {
    if (s === '.') continue
    if (s === '..') {
      if (out.length > 1 || (out.length === 1 && !/^[a-zA-Z]:$/.test(out[0]))) out.pop()
      continue
    }
    out.push(s)
  }
  return out
}

/**
 * Does `raw` (absolute, relative to `cwd`, `~`-based, `/C:/…`, `file://…`, either slash) name
 * one of the protected locations? Errs on the side of asking: the path as written and the path
 * after resolving `.`/`..` against `cwd` are both checked.
 */
export function isSensitivePath(raw: string, cwd: string | null | undefined): boolean {
  let p = raw.trim().replace(/^["'`]+|["'`]+$/g, '')
  if (!p) return false
  p = fileUrlToPath(p) ?? normalizeAgyPath(p)
  const written = segments(p)
  const resolved =
    isAbsolute(p) || !cwd
      ? collapse(written)
      : collapse([...segments(normalizeAgyPath(cwd)), ...written])
  return [...written, ...resolved].some((s) => isSensitiveSegment(canonicalSegment(s)))
}

/** Argument keys that hold a path in agy's tools (Path, TargetFile, AbsolutePath, DirectoryPath, Cwd…). */
const PATH_KEY = /path|file|dir|folder|cwd|uri|url|target|source|dest/i
/** Keys that hold text rather than a path, even if the name looks like one (e.g. FileContent). */
const TEXT_KEY = /content|text|instruction|description|summary|query|pattern/i
const COMMAND_KEY = /^commandline$|^command$/i

function* pathValues(input: Record<string, unknown> | undefined): Generator<string> {
  if (!input) return
  for (const [k, v] of Object.entries(input)) {
    if (!PATH_KEY.test(k) || TEXT_KEY.test(k)) continue
    if (typeof v === 'string') yield v
    else if (Array.isArray(v)) for (const x of v) if (typeof x === 'string') yield x
  }
}

/** The words of a command line (or a title), split on blanks, quotes, `=` and shell punctuation. */
function words(text: string): string[] {
  return text.split(/[\s"'`=;|&<>(),]+/).filter((w) => w.length > 0)
}

function* commandWords(input: Record<string, unknown> | undefined): Generator<string> {
  if (!input) return
  for (const [k, v] of Object.entries(input))
    if (COMMAND_KEY.test(k) && typeof v === 'string') yield* words(v)
}

// Nested records occur in batch operations. If the structure is too deep or
// large to inspect, do not issue a reusable grant.
function nestedSensitive(input: unknown, cwd: string | null | undefined): boolean {
  const pending: unknown[] = [input]
  let budget = 1024
  while (pending.length) {
    const value = pending.pop()
    if (!value || typeof value !== 'object') continue
    const record = value as Record<string, unknown>
    for (const child of Object.values(record)) {
      if (--budget < 0) return true
      if (child && typeof child === 'object') pending.push(child)
    }
    if (value === input) continue
    for (const path of pathValues(record)) if (isSensitivePath(path, cwd)) return true
    for (const word of commandWords(record)) if (isSensitivePath(word, cwd)) return true
  }
  return false
}

/** Does this tool call read, write or run something in a protected location? */
export function touchesSensitivePath(tc: AcpToolCall, cwd: string | null | undefined): boolean {
  const candidates: string[] = []
  for (const input of [tc.args, tc.rawInput]) {
    candidates.push(...pathValues(input), ...commandWords(input))
  }
  for (const l of tc.locations ?? []) candidates.push(l.path)
  for (const c of tc.content ?? []) if (c.type === 'diff') candidates.push(c.path)
  if (tc.title) candidates.push(...words(tc.title))
  // A command's own working folder decides where its relative words point.
  const runIn = [...pathValues(tc.args), ...pathValues(tc.rawInput)].find((v) =>
    isAbsolute(normalizeAgyPath(v))
  )
  const base = tc.kind === 'execute' && runIn ? runIn : cwd
  return (
    candidates.some((c) => isSensitivePath(c, base)) ||
    nestedSensitive(tc.args, base) ||
    nestedSensitive(tc.rawInput, base)
  )
}
