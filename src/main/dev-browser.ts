import { WebContentsView, type BrowserWindow } from 'electron'
import { randomUUID } from 'node:crypto'
import { isLocal, targetUrl } from './dev-profiles'
import type { DevRect, PageInfo } from '../shared/dev-workspace'
import { maskText } from './mcp-mask'

export class DevBrowser {
  private view?: WebContentsView
  private attached?: BrowserWindow
  private allowed = new Set<string>()
  private origin = ''
  private generation = 0
  private status = 0
  private failed = false
  private verifyTimer?: ReturnType<typeof setTimeout>
  private claim?: ReturnType<typeof setTimeout>
  private state: PageInfo = {
    url: '',
    title: '',
    loading: false,
    back: false,
    forward: false,
    logs: [],
    autoVerify: false
  }
  constructor(
    private window: () => BrowserWindow | null,
    private changed: () => void,
    private picked: (value: string) => void,
    private approve: (url: string) => Promise<boolean>,
    private shortcut: (key: 'terminal' | 'browser' | 'capture') => void
  ) {}
  snapshot(): PageInfo {
    return { ...this.state, logs: [...this.state.logs] }
  }
  get local(): boolean {
    return !!this.origin && isLocal(new URL(this.origin))
  }
  get localDocument(): boolean {
    const wc = this.view?.webContents
    return (
      !!wc &&
      !wc.isDestroyed() &&
      !wc.isLoading() &&
      !this.failed &&
      this.local &&
      wc.getURL() === this.state.url
    )
  }
  private log(msg: string): void {
    this.state.logs = [...this.state.logs.slice(-149), maskText(msg.slice(0, 1500))]
    clearTimeout(this.claim)
    this.claim = setTimeout(() => this.changed(), 70)
  }
  private init(): WebContentsView {
    if (this.view) return this.view
    const view = new WebContentsView({
      webPreferences: {
        partition: 'preview-' + randomUUID(),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
        webviewTag: false,
        disableDialogs: true
      }
    })
    this.view = view
    const wc = view.webContents
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    wc.session.setPermissionCheckHandler(() => false)
    wc.session.setPermissionRequestHandler((_w, _p, cb) => cb(false))
    wc.session.on('will-download', (e) => e.preventDefault())
    wc.session.webRequest.onBeforeRequest((d, cb) => {
      let allow: boolean
      try {
        const url = new URL(d.url)
        if (url.protocol === 'ws:') url.protocol = 'http:'
        if (url.protocol === 'wss:') url.protocol = 'https:'
        const main = d.resourceType === 'mainFrame'
        allow = main
          ? this.allowed.has(url.origin) &&
            ['http:', 'https:'].includes(url.protocol) &&
            !url.username &&
            !url.password
          : ['data:', 'blob:'].includes(url.protocol) ||
            url.origin === this.origin ||
            (isLocal(url) && this.local) ||
            (!isLocal(url) && url.protocol === 'https:' && !this.local)
      } catch {
        allow = false
      }
      cb({ cancel: !allow })
    })
    const navigate = (e: {
      url: string
      isMainFrame: boolean
      preventDefault: () => void
    }): void => {
      if (!e.isMainFrame) return
      try {
        const url = targetUrl(e.url)
        if (url.origin === this.origin) return
        if (!this.local && isLocal(url)) {
          e.preventDefault()
          return
        }
      } catch {
        e.preventDefault()
        return
      }
      e.preventDefault()
      this.log('↗ ' + e.url)
      void this.navigate(e.url).catch(() => this.log('Navigation blocked'))
    }
    wc.on('will-frame-navigate', navigate)
    wc.on('will-redirect', navigate)
    wc.on('did-start-loading', () => {
      this.state.loading = true
      this.state.report = undefined
      this.failed = false
      this.status = 0
      this.changed()
    })
    wc.on('did-navigate', (_e, url, code) => {
      this.status = code
      this.state.url = url
      this.origin = new URL(url).origin
      this.state.logs = []
    })
    wc.on('did-navigate-in-page', (_e, url, main) => {
      if (main) {
        this.state.url = url
        this.sync()
      }
    })
    wc.on('did-fail-load', (_e, code, msg, _url, main) => {
      if (main && code !== -3) {
        this.failed = true
        this.log(msg)
        this.state.report = msg
        this.sync()
      }
    })
    wc.on('did-stop-loading', () => {
      this.sync()
      this.auto()
    })
    wc.on('page-title-updated', () => this.sync())
    wc.on('console-message', (e) => this.log(e.level + ' · ' + e.message))
    wc.on('render-process-gone', () => {
      this.failed = true
      this.state.report = 'Renderer stopped'
      this.sync()
    })
    wc.on('before-input-event', (e, input) => {
      if (input.type === 'keyDown' && input.control && !input.alt && !input.meta) {
        const action =
          input.code === 'Backquote'
            ? 'terminal'
            : input.shift && input.code === 'KeyB'
              ? 'browser'
              : input.shift && input.code === 'KeyS'
                ? 'capture'
                : undefined
        if (action) {
          e.preventDefault()
          if (!input.isAutoRepeat) this.shortcut(action)
          return
        }
      }
      if (input.type === 'keyDown' && input.key === 'Escape' && this.state.picking) {
        e.preventDefault()
        this.endPick()
      }
    })
    return view
  }
  private sync(): void {
    const wc = this.view?.webContents
    if (!wc || wc.isDestroyed()) return
    this.state.title = wc.getTitle().slice(0, 180)
    this.state.loading = wc.isLoading()
    this.state.back = wc.navigationHistory.canGoBack()
    this.state.forward = wc.navigationHistory.canGoForward()
    this.changed()
  }
  async navigate(raw: string): Promise<void> {
    const url = targetUrl(raw)
    const turn = ++this.generation
    if (!isLocal(url) && !this.allowed.has(url.origin) && !(await this.approve(url.origin))) return
    if (turn !== this.generation) return
    this.allowed.add(url.origin)
    this.origin = url.origin
    this.state.url = url.href
    this.state.report = undefined
    this.endPick()
    const wc = this.init().webContents
    this.changed()
    try {
      await wc.loadURL(url.href)
    } catch {
      if (turn === this.generation) {
        this.failed = true
        this.sync()
      }
    }
  }
  bounds(rect: DevRect): void {
    const win = this.window()
    if (!win || win.isDestroyed() || !this.state.url) return
    const { width: w, height: h } = win.getContentBounds()
    if (
      !rect ||
      ![rect.width, rect.height, rect.x, rect.y].every(Number.isFinite) ||
      rect.y < 40 ||
      rect.x < 0 ||
      rect.width < 20 ||
      rect.height < 20 ||
      rect.x + rect.width > w + 2 ||
      rect.y + rect.height > h + 2
    ) {
      this.hide()
      return
    }
    const view = this.init()
    if (this.attached !== win) {
      this.hide()
      win.contentView.addChildView(view)
      this.attached = win
    }
    view.setBounds({
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height)
    })
  }
  hide(): void {
    if (this.view && this.attached && !this.attached.isDestroyed())
      this.attached.contentView.removeChildView(this.view)
    this.attached = undefined
  }
  history(action: 'back' | 'forward' | 'refresh'): void {
    const wc = this.view?.webContents
    if (!wc) return
    if (action === 'refresh') {
      void this.navigate(this.state.url)
      return
    }
    const h = wc.navigationHistory
    if (action === 'back' && h.canGoBack()) h.goBack()
    if (action === 'forward' && h.canGoForward()) h.goForward()
  }
  setAuto(enabled: boolean): void {
    this.state.autoVerify = enabled
    this.changed()
    this.auto()
  }
  auto(): void {
    clearTimeout(this.verifyTimer)
    if (this.state.autoVerify && this.localDocument)
      this.verifyTimer = setTimeout(() => void this.verify().catch(() => {}), 500)
  }
  async read(): Promise<string> {
    const wc = this.view?.webContents
    if (!wc || this.failed || wc.isLoading()) throw Error('DEV_PAGE')
    const text = await wc.executeJavaScriptInIsolatedWorld(1001, [
      { code: "(document.body?.innerText || '').slice(0, 16000)" }
    ])
    return maskText(String(text))
  }
  async interact(
    action: 'inspect' | 'click' | 'fill' | 'get',
    selector: string,
    value: string
  ): Promise<string> {
    if (!this.localDocument || selector.length > 600 || value.length > 4000) throw Error('DEV_PAGE')
    const wc = this.view!.webContents
    const url = wc.getURL()
    const code =
      '(' +
      String(async (action: string, selector: string, value: string, url: string) => {
        if (location.href !== url) throw Error('navigation')
        if (action === 'get') {
          const target = new URL(selector, location.href)
          if (target.origin !== location.origin || target.username || target.password)
            throw Error('origin')
          const r = await fetch(target, {
            credentials: 'omit',
            redirect: 'error',
            signal: AbortSignal.timeout(8000)
          })
          const reader = r.body?.getReader()
          const part = await reader?.read()
          void reader?.cancel()
          return r.status + ' ' + new TextDecoder().decode(part?.value?.subarray(0, 10000))
        }
        if (action === 'inspect') {
          return Array.from(
            document.querySelectorAll('a,button,input,textarea,select,[role=button]')
          )
            .filter((node) => node.getClientRects().length)
            .slice(0, 100)
            .map((node) =>
              [
                node.tagName,
                node.id,
                node.getAttribute('name'),
                node.getAttribute('type'),
                node.getAttribute('aria-label'),
                node.textContent?.trim().slice(0, 100)
              ]
                .filter(Boolean)
                .join(' ')
            )
            .join('\n')
        }
        const nodes = document.querySelectorAll(selector)
        const el = nodes[0]
        if (
          nodes.length !== 1 ||
          !(el instanceof HTMLElement) ||
          !el.getClientRects().length ||
          el.matches(':disabled,input[type=file],input[type=password]')
        )
          throw Error('element')
        if (action === 'click') el.click()
        else {
          if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) || el.readOnly)
            throw Error('input')
          el.focus()
          el.value = value
          el.dispatchEvent(new Event('input', { bubbles: true }))
          el.dispatchEvent(new Event('change', { bubbles: true }))
        }
        return 'OK'
      }) +
      ')(...' +
      JSON.stringify([action, selector, value, url]) +
      ')'
    const result = await wc.executeJavaScriptInIsolatedWorld(1001, [{ code }])
    if (!this.localDocument || wc.getURL() !== url) throw Error('DEV_PAGE')
    this.auto()
    return maskText(String(result).slice(0, 12000))
  }
  async verify(): Promise<string> {
    const token = this.generation
    let text = ''
    try {
      text = await this.read()
    } catch {
      if (token !== this.generation) throw Error('DEV_PAGE')
    }
    const errors = this.state.logs.filter((x) => x.startsWith('error')).length
    const result =
      (this.failed || this.status >= 400 || !text.trim() || errors ? '⚠ ' : '✓ ') +
      'HTTP ' +
      (this.status || '—') +
      ' · ' +
      text.length +
      ' chars · ' +
      errors +
      ' errors'
    if (token === this.generation) {
      this.state.report = result
      this.changed()
    }
    return result
  }
  async capture(): Promise<string> {
    const wc = this.view?.webContents
    if (!wc || this.failed || wc.isLoading()) throw Error('DEV_PAGE')
    // A minimized or newly attached view may not yet have a compositor surface.
    const imageResult = await wc.capturePage(undefined, { stayHidden: true }).catch(() => null)
    if (!imageResult || imageResult.isEmpty()) {
      const d = wc.debugger
      const own = !d.isAttached()
      if (own) d.attach('1.3')
      try {
        const result = await d.sendCommand('Page.captureScreenshot', {
          format: 'jpeg',
          quality: 80,
          fromSurface: true,
          captureBeyondViewport: false
        })
        if (!result.data) throw Error('DEV_PAGE')
        return result.data
      } finally {
        if (own && d.isAttached()) d.detach()
      }
    }
    let image = imageResult
    if (image.isEmpty()) throw Error('DEV_PAGE')
    if (image.getSize().width > 1600) image = image.resize({ width: 1600 })
    return image.toJPEG(85).toString('base64')
  }
  private endPick(): void {
    const d = this.view?.webContents.debugger
    if (d?.isAttached()) d.detach()
    this.state.picking = false
    this.changed()
  }
  async pick(): Promise<void> {
    const d = this.view?.webContents.debugger
    if (!d) throw Error('DEV_PAGE')
    if (this.state.picking) {
      this.endPick()
      return
    }
    d.attach('1.3')
    const listener = async (
      _e: Electron.Event,
      method: string,
      params: Record<string, unknown>
    ): Promise<void> => {
      if (method !== 'Overlay.inspectNodeRequested') return
      try {
        const { node } = await d.sendCommand('DOM.describeNode', {
          backendNodeId: params.backendNodeId
        })
        const attr: string[] = node.attributes ?? []
        const fields: string[] = []
        for (let i = 0; i < attr.length; i += 2)
          if (['id', 'class', 'aria-label', 'role', 'data-testid'].includes(attr[i]))
            fields.push(attr[i] + '=' + JSON.stringify(attr[i + 1].slice(0, 160)))
        this.picked(
          maskText(
            '<' + node.nodeName.toLowerCase() + ' ' + fields.join(' ') + '> · ' + this.state.url
          )
        )
      } catch {
        this.log('Selection failed')
      } finally {
        this.endPick()
      }
    }
    d.on('message', listener)
    d.once('detach', () => {
      d.off('message', listener)
      this.state.picking = false
      this.changed()
    })
    try {
      await d.sendCommand('DOM.enable')
      await d.sendCommand('Overlay.enable')
      await d.sendCommand('Overlay.setInspectMode', {
        mode: 'searchForNode',
        highlightConfig: {
          showInfo: true,
          contentColor: { r: 131, g: 102, b: 255, a: 0.28 },
          borderColor: { r: 160, g: 140, b: 255, a: 1 }
        }
      })
      this.state.picking = true
      this.changed()
    } catch {
      this.endPick()
      throw Error('DEV_PAGE')
    }
  }
  dispose(): void {
    this.generation++
    clearTimeout(this.verifyTimer)
    clearTimeout(this.claim)
    this.endPick()
    this.hide()
    const wc = this.view?.webContents
    this.view = undefined
    if (wc && !wc.isDestroyed()) wc.close({ waitForBeforeUnload: false })
    this.origin = ''
    this.allowed.clear()
    this.state = {
      url: '',
      title: '',
      loading: false,
      back: false,
      forward: false,
      logs: [],
      autoVerify: false
    }
    this.changed()
  }
}
