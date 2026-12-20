// Browser equivalents of the native pickers. Only fixture names cross into the prototype.
import samplePage from './sample-page.html?raw'
export const root = 'E:\\antigravity_prove'
export const files: Record<string, string> = {
  'docs/board.html': samplePage,
  'README.md':
    '# Antigravity Desktop\n\n当前项目的交互原型。\n\n- [输入解析器](src/parser.ts)\n- [设计笔记](docs/notes.md)',
  'src/parser.ts': 'export function parse(input: string) {\n  return input.trim()\n}\n',
  'docs/notes.md':
    '# 设计笔记\n\n## 待讨论\n\n- 输入框的焦点反馈\n- 用量时间范围的选中态\n- 工具浮层的层级',
  'src/theme.css': ':root {\n  --accent: #9a86ff;\n}\n'
}
export function relative(path: string): string {
  return path
    .replaceAll('\\', '/')
    .replace(/^.*?antigravity_prove\//i, '')
    .replace(/^\.\//, '')
}
export function pick(title: string, options: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog')
    dialog.className = 'proto-picker'
    dialog.setAttribute('aria-label', title)
    const heading = document.createElement('h2')
    heading.textContent = title
    dialog.append(heading)
    for (const value of [...options, '取消']) {
      const b = document.createElement('button')
      b.type = 'button'
      b.textContent = value
      b.className = 'btn'
      b.onclick = () => dialog.close(value === '取消' ? '' : value)
      dialog.append(b)
    }
    dialog.onclose = () => {
      dialog.remove()
      resolve(dialog.returnValue || null)
    }
    document.body.append(dialog)
    dialog.showModal()
  })
}
export function notice(text: string): void {
  const box = document.createElement('div')
  box.className = 'proto-notice'
  box.setAttribute('role', 'status')
  box.textContent = text
  document.body.append(box)
  setTimeout(() => box.remove(), 3000)
}

export function readLocal<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem('prototype.v1.' + key) || 'null') ?? fallback
  } catch {
    return fallback
  }
}
export function saveLocal(key: string, value: unknown): void {
  try {
    localStorage.setItem('prototype.v1.' + key, JSON.stringify(value))
  } catch {
    notice('浏览器存储不可用，本次修改仅保留在当前页面。')
  }
}
// Mirrors Electron nativeTheme for the bundled renderer stylesheet, preserving all media branches.
const themeRules = new Map<CSSMediaRule, string>()
type Mode = 'dark' | 'light'
let themeSource: Mode | 'system' = 'system'
const schemes: MediaQueryList[] = []

/** In Electron a set theme also decides what matchMedia reports; the app's scripts rely on it. */
function scheme(mode: Mode, system: MediaQueryList): MediaQueryList {
  const list = Object.defineProperties(new EventTarget(), {
    media: { value: system.media },
    matches: { get: () => (themeSource === 'system' ? system.matches : themeSource === mode) }
  }) as MediaQueryList
  system.addEventListener('change', () => {
    if (themeSource === 'system') list.dispatchEvent(new Event('change'))
  })
  schemes.push(list)
  return list
}
if (window.matchMedia) {
  const native = window.matchMedia.bind(window)
  const lists: Record<string, MediaQueryList> = {}
  for (const mode of ['dark', 'light'] as const) {
    const query = `(prefers-color-scheme: ${mode})`
    lists[query] = scheme(mode, native(query))
  }
  window.matchMedia = (query) => lists[query] ?? native(query)
}

export function theme(value: Mode | 'system'): void {
  for (const sheet of document.styleSheets) {
    for (const rule of sheet.cssRules) {
      if (!(rule instanceof CSSMediaRule)) continue
      const original = themeRules.get(rule) ?? rule.conditionText
      if (!original.includes('prefers-color-scheme:')) continue
      themeRules.set(rule, original)
      rule.media.mediaText =
        value === 'system'
          ? original
          : original.replace(/\(prefers-color-scheme:\s*(dark|light)\)/g, (_, mode: string) =>
              mode === value ? '(min-width: 0px)' : '(max-width: 0px)'
            )
    }
  }
  const before = schemes.map((s) => s.matches)
  themeSource = value
  schemes.forEach((s, i) => s.matches !== before[i] && s.dispatchEvent(new Event('change')))
}
export function sampleImage(title: string): string {
  const canvas = document.createElement('canvas')
  canvas.width = 800
  canvas.height = 440
  const c = canvas.getContext('2d')!
  c.fillStyle = '#171329'
  c.fillRect(0, 0, 800, 440)
  c.fillStyle = '#27203f'
  c.fillRect(20, 20, 760, 400)
  c.fillStyle = '#edeafd'
  c.font = '26px Segoe UI, sans-serif'
  c.fillText(title, 50, 76)
  c.fillStyle = '#a398bc'
  c.font = '16px Segoe UI, sans-serif'
  c.fillText('项目活动 · 最近 7 天', 50, 115)
  ;[84, 145, 110, 195, 170, 210, 162].forEach((h, i) => {
    c.fillStyle = i === 6 ? '#96d5c5' : '#a795d5'
    c.fillRect(55 + i * 98, 365 - h, 55, h)
  })
  return canvas.toDataURL('image/png')
}
