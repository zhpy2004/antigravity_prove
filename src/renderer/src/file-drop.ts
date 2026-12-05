import { useEffect, useLayoutEffect, useRef, useState } from 'react'

/** A drag that carries files from outside the app (not text, not a queued message being moved). */
function carriesFiles(e: DragEvent): boolean {
  const dt = e.dataTransfer
  if (!dt) return false
  return Array.from(dt.types ?? []).includes('Files') || (dt.files?.length ?? 0) > 0
}

/**
 * Makes the element `zone()` returns a drop target for files: while files are dragged over it
 * the returned element is that zone (draw the veil there), else null. Dropping anywhere in it
 * hands the files to `onFiles`.
 */
export function useFileDrop(
  zone: () => HTMLElement | null,
  onFiles: (files: File[]) => void
): HTMLElement | null {
  const [over, setOver] = useState<HTMLElement | null>(null)
  const zoneRef = useRef(zone)
  const onFilesRef = useRef(onFiles)
  useLayoutEffect(() => {
    zoneRef.current = zone
    onFilesRef.current = onFiles
  })

  useEffect(() => {
    const el = zoneRef.current()
    if (!el) return
    // dragenter / dragleave fire for every child crossed; count them to know when it really left.
    let depth = 0
    const reset = (): void => {
      depth = 0
      setOver(null)
    }
    const onEnter = (e: DragEvent): void => {
      if (!carriesFiles(e)) return
      e.preventDefault()
      depth++
      setOver(el)
    }
    const onOver = (e: DragEvent): void => {
      if (!carriesFiles(e)) return
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
    }
    const onLeave = (e: DragEvent): void => {
      if (!carriesFiles(e)) return
      depth = Math.max(0, depth - 1)
      if (depth === 0) setOver(null)
    }
    const onDrop = (e: DragEvent): void => {
      if (!carriesFiles(e)) return
      e.preventDefault()
      reset()
      const files = [...(e.dataTransfer?.files ?? [])]
      if (files.length) onFilesRef.current(files)
    }
    el.addEventListener('dragenter', onEnter)
    el.addEventListener('dragover', onOver)
    el.addEventListener('dragleave', onLeave)
    el.addEventListener('drop', onDrop)
    window.addEventListener('dragend', reset)
    window.addEventListener('blur', reset)
    return () => {
      el.removeEventListener('dragenter', onEnter)
      el.removeEventListener('dragover', onOver)
      el.removeEventListener('dragleave', onLeave)
      el.removeEventListener('drop', onDrop)
      window.removeEventListener('dragend', reset)
      window.removeEventListener('blur', reset)
    }
  }, [])

  return over
}
