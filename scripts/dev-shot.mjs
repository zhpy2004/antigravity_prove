// Dev tool: screenshot the running dev app through Chrome DevTools Protocol, even when the
// window is behind other windows. Start the app with:  AGY_DEV_CDP_PORT=9333 npm run dev
//
//   node scripts/dev-shot.mjs <out.png> [--url <url>] [--port 9333] [--width 1440 --height 900]
//                             [--scheme dark|light] [--eval <js>] [--restore]
//
// --url       navigate the app's page there first (e.g. the preview page)
// --width/-h  emulate a window size for the shot (cleared afterwards)
// --eval      run this JavaScript in the page before the shot (e.g. click a button)
// --restore   navigate back to the original page after the shot
import { writeFileSync } from 'node:fs'

const args = process.argv.slice(2)
const out = args[0]
const opt = (name, dflt) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? args[i + 1] : dflt
}
if (!out) {
  console.error(
    'usage: node scripts/dev-shot.mjs <out.png> [--url u] [--port p] [--width w --height h] [--scheme s] [--restore]'
  )
  process.exit(2)
}
const port = opt('port', '9333')
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json()
const page = targets.find((t) => t.type === 'page' && !t.url.startsWith('devtools://'))
if (!page) throw new Error('no page target; is the app running with AGY_DEV_CDP_PORT?')

const ws = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((r, j) => {
  ws.onopen = r
  ws.onerror = j
})
let id = 0
const pending = new Map()
ws.onmessage = (m) => {
  const msg = JSON.parse(m.data)
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg)
    pending.delete(msg.id)
  }
}
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const my = ++id
    pending.set(my, (msg) =>
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result)
    )
    ws.send(JSON.stringify({ id: my, method, params }))
  })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const original = page.url
const url = opt('url')
if (url) {
  await send('Page.navigate', { url })
  await sleep(1800)
}
const scheme = opt('scheme')
if (scheme)
  await send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-color-scheme', value: scheme }]
  })
const w = opt('width')
const h = opt('height')
if (w && h)
  await send('Emulation.setDeviceMetricsOverride', {
    width: +w,
    height: +h,
    deviceScaleFactor: 1,
    mobile: false
  })
await sleep(400)
const evalJs = opt('eval')
if (evalJs) {
  await send('Runtime.evaluate', { expression: evalJs })
  await sleep(400)
}
const { data } = await send('Page.captureScreenshot', { format: 'png' })
writeFileSync(out, Buffer.from(data, 'base64'))
console.log(`wrote ${out}`)
if (w && h) await send('Emulation.clearDeviceMetricsOverride')
if (scheme) await send('Emulation.setEmulatedMedia', { features: [] })
if (url && args.includes('--restore')) await send('Page.navigate', { url: original })
ws.close()
process.exit(0)
