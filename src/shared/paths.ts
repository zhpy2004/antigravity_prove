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

/**
 * session/list reports cwd as `E:\x`, `/E:/x` or URL-encoded `/E%3A/x` for the same
 * folder. Decode, then normalize; no trailing separator except on a drive root.
 */
export function normalizeCwd(cwd: string): string {
  let p = cwd
  if (/%[0-9a-fA-F]{2}/.test(p)) {
    try {
      p = decodeURIComponent(p)
    } catch {
      return cwd
    }
  }
  p = normalizeAgyPath(p)
  if (/^[A-Z]:\\$/.test(p)) return p
  return p.replace(/[\\/]+$/, '')
}

/** Last path segment, for display ("E:\a\proj" → "proj"); a drive root stays as is. */
export function folderName(p: string): string {
  const trimmed = p.replace(/[\\/]+$/, '')
  if (/^[A-Za-z]:$/.test(trimmed)) return p
  return trimmed.split(/[\\/]/).pop() || p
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
