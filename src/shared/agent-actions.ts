/** Recognising what the agent did (PR creation) from its tool calls and text. Pure functions. */

export interface PrUrl {
  url: string
  owner: string
  repo: string
  number: number
}

// Owner and repo characters GitHub allows; the number must end the URL (no /files, no query).
const PR_URL =
  /https:\/\/github\.com\/([A-Za-z0-9](?:[A-Za-z0-9-]*))\/([A-Za-z0-9._-]+)\/pull\/(\d+)(?![\w/-])(?!\.\w)/g

function matchPr(m: RegExpMatchArray | RegExpExecArray): PrUrl {
  return { url: m[0], owner: m[1], repo: m[2], number: Number(m[3]) }
}

/** Every `https://github.com/<o>/<r>/pull/<n>` in the text (not `/pull/n/files`, not issues). */
export function findPrUrls(text: string): PrUrl[] {
  const seen = new Set<string>()
  const out: PrUrl[] = []
  for (const m of text.matchAll(PR_URL)) {
    if (seen.has(m[0])) continue
    seen.add(m[0])
    out.push(matchPr(m))
  }
  return out
}

/** PR URLs inside `<pr-created>…</pr-created>`; tags holding anything else are ignored. */
export function prCreatedTags(text: string): string[] {
  const out: string[] = []
  for (const m of text.matchAll(/<pr-created>([\s\S]*?)<\/pr-created>/g)) {
    const body = m[1].trim()
    const found = findPrUrls(body)
    if (found.length === 1 && found[0].url === body && !out.includes(body)) out.push(body)
  }
  return out
}

/** Whether a shell command line runs `gh pr create` (text inside quotes does not count). */
export function isGhPrCreate(commandLine: string): boolean {
  const bare = commandLine.replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, ' ')
  return /\bgh\s+pr\s+create\b/.test(bare)
}
