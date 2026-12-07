import { randomUUID } from 'node:crypto'
import { previewFile } from './file-preview'

const prefix = 'agy-widget://preview/'
export type WidgetDomains = {
  connectDomains: string[]
  resourceDomains: string[]
  frameDomains: string[]
  baseUriDomains: string[]
}
export function widgetDomains(raw: unknown): WidgetDomains {
  function origins(name: string): string[] {
    const values = (raw as Record<string, unknown> | undefined)?.[name]
    if (!Array.isArray(values)) return []
    return [
      ...new Set(
        values.slice(0, 24).filter((v): v is string => {
          if (
            typeof v !== 'string' ||
            v.length > 260 ||
            !/^(?:https?|wss?):\/\/(?:\*\.)?(?:[a-z0-9-]+(?:\.[a-z0-9-]+)*|\[[a-f0-9:]+\])(?::\d{1,5})?$/i.test(
              v
            )
          )
            return false
          try {
            const url = new URL(v.replace('://*.', '://app.'))
            return !!url.hostname && (name === 'connectDomains' || /^https?:$/.test(url.protocol))
          } catch {
            return false
          }
        })
      )
    ]
  }
  return {
    connectDomains: origins('connectDomains'),
    resourceDomains: origins('resourceDomains'),
    frameDomains: origins('frameDomains'),
    baseUriDomains: origins('baseUriDomains')
  }
}
function policy(domains?: WidgetDomains): string {
  const d = widgetDomains(domains)
  const resources = d.resourceDomains.join(' ')
  return [
    "default-src 'none'",
    "script-src 'unsafe-inline' " + resources,
    "style-src 'unsafe-inline' " + resources,
    'img-src data: blob: ' + resources,
    'font-src data: blob: ' + resources,
    'media-src data: blob: ' + resources,
    'base-uri ' + (d.baseUriDomains.join(' ') || "'none'"),
    "form-action 'none'",
    'frame-src ' + (d.frameDomains.join(' ') || "'none'"),
    'connect-src ' + (d.connectDomains.join(' ') || "'none'"),
    'sandbox allow-scripts'
  ].join('; ')
}
const tailwind =
  /<script\s+src=["']https:\/\/www\.gstatic\.com\/antigravity\/web\/dev\/tailwindcss\.min\.js["']\s*>\s*<\/script>/gi
const theme =
  '--muted-foreground:GrayText;--placeholder:GrayText;--code-foreground:CanvasText;--primary:Highlight;--primary-foreground:HighlightText;--secondary:ButtonFace;--secondary-foreground:ButtonText;--link:LinkText;--success:#16804d;--warning:#b56a00;--error:#c53042;--chart-1:#6558ee;--chart-2:#0891b2;--chart-3:#139869;--chart-4:#d97706;--chart-5:#db4771'

// A file path never crosses into the child frame. Short-lived, one-use URLs carry no IPC access.
export class WidgetPreview {
  private pending = new Map<string, { html: string; expires: number; domains?: WidgetDomains }>()
  constructor(
    private now: () => number = Date.now,
    private tailwindSource?: () => string
  ) {}
  async open(
    cwd: string | null | undefined,
    path: unknown,
    session: { id: string; home: string }
  ): Promise<string> {
    if (typeof path !== 'string' || !/\.html?$/i.test(path)) throw Error('WIDGET_DENIED')
    const result = await previewFile(cwd, path, session)
    if (result.kind !== 'text') throw Error('WIDGET_DENIED')
    // Multiple identical tags must not multiply an untrusted file into gigabytes of script.
    let bundled = false
    return this.publish(
      result.text.replace(tailwind, () => {
        if (bundled || !this.tailwindSource) return ''
        bundled = true
        return '<script>' + this.tailwindSource().replace(/<\/script/gi, '<\\/script') + '</script>'
      })
    )
  }
  publish(html: string, domains?: WidgetDomains): string {
    if (!html.trim() || Buffer.byteLength(html) > 10 * 1024 * 1024) throw Error('WIDGET_DENIED')
    const url = prefix + randomUUID()
    for (const [key, item] of this.pending) if (item.expires <= this.now()) this.pending.delete(key)
    let size = html.length
    for (const item of this.pending.values()) size += item.html.length
    for (const [key, item] of this.pending) {
      if (this.pending.size < 16 && size <= 16 * 1024 * 1024) break
      this.pending.delete(key)
      size -= item.html.length
    }
    this.pending.set(url, { html, domains, expires: this.now() + 30000 })
    return url
  }
  allows(url: string): boolean {
    const item = this.pending.get(url)
    return !!item && item.expires > this.now()
  }
  serve(url: string): Response {
    const item = this.pending.get(url)
    this.pending.delete(url)
    if (!item || item.expires <= this.now()) return new Response(null, { status: 404 })
    const defaults =
      '<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>:root{color-scheme:light dark;--foreground:CanvasText;--background:Canvas;--content:Canvas;--card:Canvas;--sidebar:Canvas;--border:GrayText;--card-border:GrayText;--accent:Highlight;' +
      theme +
      '}body{font:14px system-ui,sans-serif;margin:0;color:var(--foreground);overflow-wrap:anywhere}img,svg,canvas{max-width:100%}</style>'
    return new Response('<!doctype html>' + defaults + item.html, {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': policy(item.domains),
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
        'Permissions-Policy':
          'camera=(), microphone=(), geolocation=(), clipboard-read=(), clipboard-write=(), display-capture=(), usb=(), serial=(), payment=()'
      }
    })
  }
}
