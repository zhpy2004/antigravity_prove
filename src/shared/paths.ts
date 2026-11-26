// agy emits the same path in three spellings within one session:
// `C:\a\b`, `C:/a/b`, `/C:/a/b`. Normalize them all to native Windows form.
// Pure string handling (no node:path) because the renderer uses this too.

const DRIVE_PATH = /^\/?([a-zA-Z]):[\\/]/

export function normalizeAgyPath(p: string): string {
  const m = DRIVE_PATH.exec(p)
  if (!m) return p
  const rest = p.slice(m[0].length).replace(/\//g, '\\')
  return `${m[1].toUpperCase()}:\\${rest}`
}

export function fileUrlToPath(u: string): string | null {
  if (!/^file:\/\//i.test(u)) return null
  let rest = u.replace(/^file:\/\//i, '')
  // file:///C:/x → "/C:/x"; file://host/share → UNC (not used by agy, but keep it sane)
  let decoded: string
  try {
    decoded = decodeURIComponent(rest)
  } catch {
    return null
  }
  if (DRIVE_PATH.test(decoded)) return normalizeAgyPath(decoded)
  rest = decoded.replace(/\//g, '\\')
  return rest.startsWith('\\') ? rest : `\\\\${rest}`
}
