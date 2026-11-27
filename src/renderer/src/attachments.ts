import { useCallback, useState } from 'react'
import type { AgyApi } from '../../shared/ipc-contract'
import type { Attachment } from '../../shared/types'

/** Thumbnails of images added in this window (path → data URL); not kept across restarts. */
const thumbs = new Map<string, string>()
export const thumbFor = (path: string): string | undefined => thumbs.get(path)

const IMAGE_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp'
}
const baseName = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p

function readDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.onerror = () => reject(r.error)
    r.readAsDataURL(file)
  })
}

/**
 * Pending attachments of one text box. Pasted images are saved by the main process (they have
 * no path); dropped and picked files are referred to by their path. Images are refused when
 * agy's promptCapabilities say it takes none.
 */
export function useAttachments(
  api: AgyApi,
  imagesAllowed: boolean
): {
  items: Attachment[]
  addPasted(files: File[]): Promise<void>
  addDropped(files: File[]): Promise<void>
  pick(): Promise<void>
  /** Adds one attachment as is (e.g. a file chosen with @). */
  add(a: Attachment): void
  remove(index: number): void
  clear(): void
} {
  const [items, setItems] = useState<Attachment[]>([])
  const push = (a: Attachment): void => setItems((prev) => [...prev, a])

  const addPasted = useCallback(
    async (files: File[]) => {
      for (const f of files) {
        if (!f.type.startsWith('image/') || !imagesAllowed) continue
        const url = await readDataUrl(f)
        const a = await api.saveAttachment(f.name || 'pasted.png', f.type, url.split(',')[1] ?? '')
        thumbs.set(a.path, url)
        push(a)
      }
    },
    [api, imagesAllowed]
  )

  const addDropped = useCallback(
    async (files: File[]) => {
      for (const f of files) {
        const path = api.pathForFile(f)
        if (!path) continue
        if (f.type.startsWith('image/') && imagesAllowed) {
          thumbs.set(path, await readDataUrl(f))
          push({ kind: 'image', path, name: f.name, mimeType: f.type })
        } else push({ kind: 'file', path, name: f.name })
      }
    },
    [api, imagesAllowed]
  )

  const pick = useCallback(async () => {
    for (const path of await api.pickFiles()) {
      const name = baseName(path)
      const mime = IMAGE_EXT[name.split('.').pop()?.toLowerCase() ?? '']
      push(
        mime && imagesAllowed
          ? { kind: 'image', path, name, mimeType: mime }
          : { kind: 'file', path, name }
      )
    }
  }, [api, imagesAllowed])

  return {
    items,
    addPasted,
    addDropped,
    pick,
    add: push,
    remove: (i) => setItems((prev) => prev.filter((_, j) => j !== i)),
    clear: () => setItems([])
  }
}
