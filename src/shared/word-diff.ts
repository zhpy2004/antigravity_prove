export interface WordPart {
  text: string
  changed: boolean
}

/** Lines longer than this are marked changed as a whole; the LCS is quadratic. */
const MAX_LINE = 500

const TOKEN = /\w+|\s+|[^\w\s]/gu

const tokenize = (s: string): string[] => s.match(TOKEN) ?? []

const merge = (parts: WordPart[]): WordPart[] => {
  const out: WordPart[] = []
  for (const p of parts) {
    const last = out[out.length - 1]
    if (last && last.changed === p.changed) last.text += p.text
    else out.push({ ...p })
  }
  return out
}

const whole = (s: string): WordPart[] => (s === '' ? [] : [{ text: s, changed: true }])

export function wordDiff(a: string, b: string): { a: WordPart[]; b: WordPart[] } {
  if (a === b) {
    const same = a === '' ? [] : [{ text: a, changed: false }]
    return { a: same, b: same.map((p) => ({ ...p })) }
  }
  if (a === '' || b === '' || a.length > MAX_LINE || b.length > MAX_LINE) {
    return { a: whole(a), b: whole(b) }
  }
  const ta = tokenize(a)
  const tb = tokenize(b)
  const n = ta.length
  const m = tb.length
  // lcs[i][j] = LCS length of ta[i..] and tb[j..]
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i][j] = ta[i] === tb[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1])
    }
  }
  const pa: WordPart[] = []
  const pb: WordPart[] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (ta[i] === tb[j]) {
      pa.push({ text: ta[i], changed: false })
      pb.push({ text: tb[j], changed: false })
      i++
      j++
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
      pa.push({ text: ta[i++], changed: true })
    } else {
      pb.push({ text: tb[j++], changed: true })
    }
  }
  while (i < n) pa.push({ text: ta[i++], changed: true })
  while (j < m) pb.push({ text: tb[j++], changed: true })
  return { a: merge(pa), b: merge(pb) }
}
