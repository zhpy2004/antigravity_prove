import { useEffect, useRef, useState } from 'react'
import type { PDFDocumentLoadingTask, PDFWorker, RenderTask } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { useI18n } from '../i18n'

/** Render page pixels only, without a PDF viewer, active links or embedded scripts. */
export function DocumentPages({
  data,
  onError
}: {
  data: Uint8Array
  onError: (reason?: 'tooLarge') => void
}): React.JSX.Element {
  const { t } = useI18n()
  const pages = useRef<HTMLDivElement>(null)
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    const container = pages.current!
    let disposed = false
    let port: Worker | undefined
    let worker: PDFWorker | undefined
    let task: PDFDocumentLoadingTask | undefined
    let observer: IntersectionObserver | undefined
    const active = new Map<HTMLCanvasElement, { render?: RenderTask }>()

    async function load(): Promise<void> {
      const pdf = await import('pdfjs-dist')
      if (disposed) return
      // Use a local module worker even under Electron's file: URL and strict CSP.
      port = new Worker(workerUrl, { type: 'module' })
      port.onerror = () => {
        if (!disposed) onError()
      }
      worker = pdf.PDFWorker.create({ port })
      task = pdf.getDocument({ data: Uint8Array.from(data), worker, useWasm: false })
      const doc = await task.promise
      if (disposed) return
      if (!doc.numPages) return onError()
      if (doc.numPages > 5000) return onError('tooLarge')

      async function draw(canvas: HTMLCanvasElement): Promise<void> {
        const job: { render?: RenderTask } = {}
        active.set(canvas, job)
        try {
          const page = await doc.getPage(Number(canvas.dataset.page))
          if (active.get(canvas) !== job) return
          const { width, height } = page.getViewport({ scale: 1 })
          const scale = Math.min(1800 / width, 4096 / height, Math.sqrt(4000000 / (width * height)))
          const viewport = page.getViewport({ scale })
          canvas.style.aspectRatio = width + ' / ' + height
          canvas.width = Math.ceil(viewport.width)
          canvas.height = Math.ceil(viewport.height)
          job.render = page.render({ canvas, viewport })
          await job.render.promise
          if (active.get(canvas) === job) setLoading(false)
          page.cleanup()
        } catch {
          if (active.get(canvas) === job) onError()
        }
      }

      observer = new IntersectionObserver(
        (entries) => {
          if (disposed) return
          for (const entry of entries) {
            const canvas = entry.target as HTMLCanvasElement
            if (entry.isIntersecting) void draw(canvas)
            else {
              active.get(canvas)?.render?.cancel()
              active.delete(canvas)
              // Keep the page's aspect ratio and scroll position, release its bitmap.
              canvas.width = canvas.height = 1
            }
          }
        },
        { root: container.parentElement, rootMargin: '400px 0px' }
      )
      for (let n = 1; n <= doc.numPages; n++) {
        const canvas = document.createElement('canvas')
        canvas.dataset.page = String(n)
        canvas.setAttribute('role', 'img')
        canvas.setAttribute('aria-label', t('previewPage', { n, total: doc.numPages }))
        container.append(canvas)
        observer.observe(canvas)
      }
    }
    void load().catch(() => {
      if (!disposed) onError()
    })
    return () => {
      disposed = true
      observer?.disconnect()
      for (const job of active.values()) job.render?.cancel()
      active.clear()
      container.replaceChildren()
      void task?.destroy().catch(() => {})
      worker?.destroy()
      port?.terminate()
    }
  }, [data, onError, t])
  return (
    <>
      {loading && <p role="status">{t('loading')}</p>}
      <div ref={pages} className="preview-pages" />
    </>
  )
}
