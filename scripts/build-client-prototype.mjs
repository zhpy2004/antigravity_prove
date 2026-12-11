// Build the real renderer with its browser-only fixture host as a double-clickable HTML file.
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import react from '@vitejs/plugin-react'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const renderer = resolve(root, 'src/renderer')
const sample = await readFile(resolve(renderer, 'src/prototype/sample-page.html'), 'utf8')
const fixtureUrl = JSON.stringify('data:text/html;charset=utf-8,' + encodeURIComponent(sample))
// Electron resolves this exact fixture URL through its custom protocol. The standalone
// browser build serves the same fixture in a sandboxed frame, after the component's checks.
const url = "(view.url === 'agy-widget://preview/prototype' ? " + fixtureUrl + ' : view.url)'
const result = await build({
  configFile: false,
  root: renderer,
  base: './',
  publicDir: false,
  plugins: [
    {
      name: 'prototype-widget-transport',
      enforce: 'pre',
      transform(source, id) {
        if (id.endsWith('/mcp-app-host.ts'))
          return source.replace('node.src = view.url', () => 'node.src = ' + url)
        if (id.endsWith('/SkillWidget.tsx'))
          return source.replace('src={view.url}', () => 'src={' + url + '}')
      }
    },
    react()
  ],
  resolve: { alias: { '@plugins/renderer': resolve(renderer, 'src/plugins/registry.ts') } },
  build: {
    target: 'esnext',
    write: false,
    assetsInlineLimit: 10_000_000,
    cssCodeSplit: false,
    modulePreload: false,
    rolldownOptions: {
      input: resolve(renderer, 'src/preview.tsx'),
      output: { codeSplitting: false }
    }
  }
})
const output = result.output
const chunks = output.filter((a) => a.type === 'chunk')
const css = output.find((a) => a.fileName.endsWith('.css'))
if (chunks.length !== 1 || !css) throw Error('Expected one standalone script and one stylesheet')
const html = [
  '<!doctype html><html lang="zh-CN" data-client-prototype><head><meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width,initial-scale=1"><title>Antigravity Desktop · 交互原型</title>',
  '<style>',
  css.source,
  '</style></head><body><div id="root"></div><script type="module">',
  chunks[0].code.replace(/<\/script/gi, '<\\/script'),
  '</script></body></html>'
].join('\n')
const path = resolve(root, 'docs/spec/client-prototype/index.html')
await mkdir(dirname(path), { recursive: true })
await writeFile(path, html, 'utf8')
console.log('Built offline prototype:', path, '(' + Buffer.byteLength(html) + ' bytes)')
