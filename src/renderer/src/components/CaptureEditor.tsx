import { useEffect, useRef, useState } from 'react'
import type { Dock } from './dev-dock'
import { reference } from './dev-dock'
import { useI18n } from '../i18n'
type Point = { x: number; y: number }
type Box = { from: Point; to: Point }
export function CaptureEditor({
  image,
  dock,
  close
}: {
  image: string
  dock: Dock
  close: (saved: boolean) => void
}): React.JSX.Element {
  const zh = useI18n().lang === 'zh'
  const node = useRef<HTMLCanvasElement>(null)
  const [boxes, set] = useState<Box[]>([])
  const [pending, draw] = useState<Box>()
  const [caption, edit] = useState('')
  const [busy, mark] = useState(false)
  const [error, fail] = useState(false)
  const [photo, load] = useState<HTMLImageElement>()
  useEffect(() => {
    const img = new Image()
    img.onload = () => load(img)
    img.onerror = () => fail(true)
    img.src = 'data:image/jpeg;base64,' + image
    return () => {
      img.onload = null
      img.onerror = null
    }
  }, [image])
  useEffect(() => {
    const canvas = node.current,
      ctx = canvas?.getContext('2d')
    if (!ctx || !photo || !canvas) return
    canvas.width = photo.width
    canvas.height = photo.height
    ctx.drawImage(photo, 0, 0)
    ctx.lineWidth = Math.max(2, photo.width / 340)
    ctx.strokeStyle = '#ed404c'
    for (const { from, to } of pending ? [...boxes, pending] : boxes)
      ctx.strokeRect(from.x, from.y, to.x - from.x, to.y - from.y)
  }, [boxes, pending, photo])
  const point = (e: React.PointerEvent<HTMLCanvasElement>): Point => {
    const el = e.currentTarget,
      r = el.getBoundingClientRect()
    return {
      x: ((e.clientX - r.x) * el.width) / r.width,
      y: ((e.clientY - r.y) * el.height) / r.height
    }
  }
  const save = async (): Promise<void> => {
    if (!photo || !node.current) return
    mark(true)
    try {
      const base64 = boxes.length ? node.current.toDataURL('image/jpeg', 0.9).split(',')[1] : image
      const att = await dock.api.saveAttachment('preview.jpg', 'image/jpeg', base64)
      reference(
        dock.id,
        (zh ? '[应用预览截图]' : '[Preview screenshot]') + ' ' + caption.trim(),
        att
      )
      close(true)
    } catch {
      fail(true)
      mark(false)
    }
  }
  return (
    <div className="work-panel capture-editor">
      <canvas
        ref={node}
        aria-label={zh ? '拖动框选截图区域' : 'Drag to highlight an area'}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          draw({ from: point(e), to: point(e) })
        }}
        onPointerMove={(e) => {
          if (pending) draw({ ...pending, to: point(e) })
        }}
        onPointerCancel={() => draw(undefined)}
        onPointerUp={(e) => {
          if (pending) {
            const to = point(e)
            if (Math.abs(to.x - pending.from.x) > 3 && Math.abs(to.y - pending.from.y) > 3)
              set([...boxes, { ...pending, to }])
            draw(undefined)
          }
        }}
      />
      <label>
        {zh ? '拖动框选，或直接添加说明' : 'Drag to highlight or add a note'}
        <textarea rows={2} value={caption} onChange={(e) => edit(e.target.value)} />
      </label>
      {error && <p role="alert">{zh ? '截图处理失败' : 'Capture failed'}</p>}
      <button disabled={!boxes.length} onClick={() => set(boxes.slice(0, -1))}>
        {zh ? '撤销' : 'Undo'}
      </button>
      <button disabled={busy} onClick={() => close(false)}>
        {zh ? '取消' : 'Cancel'}
      </button>
      <button className="primary" disabled={busy || !photo} onClick={() => void save()}>
        {zh ? '加入草稿' : 'Add to draft'}
      </button>
    </div>
  )
}
