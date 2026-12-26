import { normalizeCwd } from '../../../shared/paths'

export function dirKey(path: string): string {
  const normalized = normalizeCwd(path)
  return /^[A-Za-z]:\\/.test(normalized) ? normalized.toLowerCase() : normalized
}

export function appendUniqueDir(
  primary: string,
  extraDirs: readonly string[],
  candidate: string
): string[] | null {
  const norm = normalizeCwd(candidate)
  if (!norm) return null
  const key = dirKey(norm)
  if (key === dirKey(primary)) return null
  if (extraDirs.some((d) => dirKey(d) === key)) return null
  return [...extraDirs, norm]
}
