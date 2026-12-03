const oneDecimal = (x: number): string => x.toFixed(1).replace(/\.0$/, '')

/**
 * Compact token count: 999 → "999", 2 916 → "2.9K", 17 012 → "17K", 1 048 576 → "1M",
 * 4 560 000 → "4.6M". Exact values belong in a tooltip (see {@link formatExact}).
 */
export function formatTokens(n: number): string {
  const r = Math.round(n)
  if (r < 1000) return String(r)
  // 999 950+ would print as "1000K", so it goes to the M branch.
  if (r < 999_950) return `${oneDecimal(r / 1000)}K`
  return `${oneDecimal(r / 1e6)}M`
}

/** 1048576 → "1,048,576" (locale-independent, for tooltips). */
export function formatExact(n: number): string {
  return Math.round(n).toLocaleString('en-US')
}
