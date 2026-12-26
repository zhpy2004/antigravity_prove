import { createContext } from 'react'
import { fileUrlToPath, normalizeAgyPath } from '../../shared/paths'

export interface FileTarget {
  path: string
  line?: number
  /** The directory to return to after opening an entry in the preview pane. */
  parent?: string
}

export const FilePreviewContext = createContext<(file: FileTarget, trigger: HTMLElement) => void>(
  () => {}
)

export const OpenDiffContext = createContext<((path?: string) => void) | undefined>(undefined)

/** Markdown may contain file URLs, drive paths or paths relative to the current document. */
export function fileTarget(href: string, documentPath?: string): FileTarget | null {
  if (!href || href.startsWith('#') || href.startsWith('//')) return null
  const [address, hash] = href.split('#')
  const raw = address.split('?')[0]
  let path: string
  try {
    path = /^file:/i.test(raw) ? (fileUrlToPath(raw) ?? '') : decodeURIComponent(raw)
  } catch {
    return null
  }
  const suffix = /:(\d+)(?::\d+)?$/.exec(path)
  if (suffix) path = path.slice(0, suffix.index)
  if (!path || (/^[a-z][\w+.-]*:/i.test(path) && !/^[a-z]:[\\/]/i.test(path))) return null
  const line = Number(/^L(\d+)/i.exec(hash ?? '')?.[1] ?? suffix?.[1])
  if (documentPath && !/^(?:[a-z]:|[\\/])/i.test(path)) {
    const end = Math.max(documentPath.lastIndexOf('/'), documentPath.lastIndexOf('\\'))
    path = documentPath.slice(0, end + 1) + path
  }
  return {
    path: normalizeAgyPath(path),
    line: Number.isSafeInteger(line) && line > 0 ? line : undefined
  }
}
