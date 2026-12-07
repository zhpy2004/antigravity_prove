export const MASK = '••••'
// Show destinations, never URL credentials or query values. Also handle URLs in
// human-readable summaries and avoid rendering bidirectional control characters.
export function maskText(text: string): string {
  return text
    .replace(/[\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/([a-z][\w+.-]{0,31}:\/\/)[^\s/?#]*@/gi, '$1' + MASK + '@')
    .replace(/([?&][^=?&\s#]+)=([^&#\s]*)/g, '$1=' + MASK)
    .replace(/(https?:\/\/[^\s#]{1,4096})#[^\s]+/gi, '$1#' + MASK)
    .replace(
      /("(?:[^"\\\s]*?(?:password|passwd|token|secret|api[_-]?key|authorization|cookie))"\s*:\s*)"(?:\\.|[^"\\])*(?:"|$)/gi,
      '$1"' + MASK + '"'
    )
    .replace(/\b(Bearer|Basic)\s+[^\s,;]+/gi, '$1 ' + MASK)
    .replace(
      /((?:password|passwd|token|secret|api[_-]?key|authorization)\s*[:=]\s*)[^\s,;]+/gi,
      '$1' + MASK
    )
}
