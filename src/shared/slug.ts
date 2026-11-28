const MAX_SLUG = 30

/**
 * Worktree/branch slug from the first message: ASCII words and digits, lowercased, joined by `-`,
 * cut to 30 chars (no trailing `-`), then `-` + 4 hex. No ASCII words → `session-<MMDD>-<4hex>`.
 */
export function worktreeSlug(firstMessage: string, rand: () => string, now: Date): string {
  const words = firstMessage.match(/[A-Za-z0-9]+/g)
  if (!words || words.length === 0) {
    const mm = String(now.getMonth() + 1).padStart(2, '0')
    const dd = String(now.getDate()).padStart(2, '0')
    return `session-${mm}${dd}-${rand()}`
  }
  const base = words.join('-').toLowerCase().slice(0, MAX_SLUG).replace(/-+$/, '')
  return `${base}-${rand()}`
}
