import { mkdtempSync, writeFileSync, rmSync, mkdirSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WidgetPreview } from '../../src/main/widget-preview'

test('widget URLs are short-lived one-use capabilities limited to HTML in the allowed session', async () => {
  const home = mkdtempSync(join(tmpdir(), 'agy-widget-'))
  const cwd = join(home, 'project')
  const session = { home, id: '11111111-1111-1111-1111-111111111111' }
  let now = 0
  const preview = new WidgetPreview(() => now)
  try {
    mkdirSync(cwd)
    writeFileSync(join(home, 'secret.html'), 'private')
    symlinkSync(home, join(cwd, 'escape'), 'junction')
    writeFileSync(join(cwd, 'widget.html'), '<button>demo</button>')
    for (const path of [
      '../secret.html',
      'escape/secret.html',
      'readme.md',
      'https://fake.test/test.html',
      '//host/a.html'
    ]) {
      await expect(preview.open(cwd, path, session)).rejects.toThrow('WIDGET_DENIED')
    }
    const url = await preview.open(cwd, 'widget.html', session)
    expect(url).not.toContain(cwd)
    expect(preview.allows(url)).toBe(true)
    const response = preview.serve(url)
    expect(response.headers.get('Content-Security-Policy')).toContain("connect-src 'none'")
    expect(response.headers.get('Content-Security-Policy')).toContain('sandbox allow-scripts')
    expect(await response.text()).toContain('<button>demo</button>')
    expect(preview.serve(url).status).toBe(404)
    const next = await preview.open(cwd, 'widget.html', session)
    now += 31000
    expect(preview.allows(next)).toBe(false)
    expect(preview.serve(next).status).toBe(404)
  } finally {
    rmSync(home, { recursive: true, force: true, maxRetries: 3 })
  }
})

test('only the documented Tailwind script is substituted offline, without network access', async () => {
  const home = mkdtempSync(join(tmpdir(), 'agy-tw-'))
  try {
    const widgets = new WidgetPreview(Date.now, () => '/* bundled runtime */')
    writeFileSync(
      join(home, 'demo.html'),
      '<script src="https://www.gstatic.com/antigravity/web/dev/tailwindcss.min.js"></script><script src="https://www.gstatic.com/antigravity/web/dev/tailwindcss.min.js"></script><p>Hello</p>'
    )
    const resp = widgets.serve(await widgets.open(home, 'demo.html', { home, id: 'session' }))
    const page = await resp.text()
    expect(page.match(/bundled runtime/g)).toHaveLength(1)
    expect(page).not.toContain('gstatic')
    expect(resp.headers.get('Content-Security-Policy')).toContain("connect-src 'none'")
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
