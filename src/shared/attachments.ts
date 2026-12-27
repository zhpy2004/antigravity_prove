/** Common audio extensions supported for ACP `audio` content blocks. */
export const AUDIO_MIME_BY_EXT: Readonly<Record<string, string>> = {
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  opus: 'audio/opus',
  flac: 'audio/flac'
}

/** Upper bound for inline base64 ACP audio blocks before falling back to `resource_link`. */
export const MAX_INLINE_AUDIO_BYTES = 10 * 1024 * 1024

export function audioMimeForName(name: string): string | undefined {
  const dot = name.lastIndexOf('.')
  if (dot < 0) return undefined
  const ext = name.slice(dot + 1).toLowerCase()
  return Object.hasOwn(AUDIO_MIME_BY_EXT, ext) ? AUDIO_MIME_BY_EXT[ext] : undefined
}
