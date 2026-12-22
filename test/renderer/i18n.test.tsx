import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '../../src/renderer/src/App'
import { Chat } from '../../src/renderer/src/components/Chat'
import { Composer } from '../../src/renderer/src/components/Composer'
import { I18nProvider } from '../../src/renderer/src/I18nProvider'
import { DEFAULT_SETTINGS } from '../../src/shared/app-settings'
import { dictionaries, initialLang } from '../../src/renderer/src/i18n'
import { relativeTime } from '../../src/renderer/src/time'
import { applyHostEvent } from '../../src/shared/transcript'
import { fakeApi, turn1View } from './helpers'

const placeholders = (s: string): string[] => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

test('every English string has a Chinese one with the same placeholders', () => {
  const { en, zh } = dictionaries
  expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort())
  for (const k of Object.keys(en) as (keyof typeof en)[]) {
    expect(zh[k], k).not.toBe('')
    expect(placeholders(zh[k]), k).toEqual(placeholders(en[k]))
  }
})

test('every i18n key is referenced in src/', () => {
  const srcRoot = resolve('src')
  const i18nPath = resolve('src/renderer/src/i18n.ts')
  const chunks: string[] = []
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (/\.tsx?$/.test(entry.name)) {
        const text = readFileSync(full, 'utf8')
        if (full === i18nPath) {
          const dictStart = text.indexOf('const en = {')
          const helperStart = text.indexOf('export const dictionaries')
          if (dictStart >= 0 && helperStart > dictStart) {
            chunks.push(text.slice(0, dictStart), text.slice(helperStart))
          }
        } else {
          chunks.push(text)
        }
      }
    }
  }
  walk(srcRoot)
  const corpus = chunks.join('\n')
  const unused = Object.keys(dictionaries.en).filter((k) => !new RegExp(`\\b${k}\\b`).test(corpus))
  expect(unused).toEqual([])
})

test('language: saved choice first, else the system language', () => {
  expect(initialLang('zh-CN', null)).toBe('zh')
  expect(initialLang('zh-TW', null)).toBe('zh')
  expect(initialLang('en-US', null)).toBe('en')
  expect(initialLang('zh-CN', 'en')).toBe('en')
  expect(initialLang('en-US', 'zh')).toBe('zh')
  expect(initialLang('en-US', 'fr')).toBe('en')
})

test('the app follows the language setting; the title bar switch saves the choice', async () => {
  const api = fakeApi()
  api.getSettings.mockResolvedValue({ ...DEFAULT_SETTINGS, lang: 'zh' })
  const { unmount } = render(<App api={api} />)
  expect(await screen.findByRole('button', { name: '新建会话' })).toBeInTheDocument()
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('要做点什么？')
  expect(document.documentElement.lang).toBe('zh-CN')
  await userEvent.click(screen.getByRole('button', { name: 'Switch to English' }))
  expect(api.updateSettings).toHaveBeenCalledWith({ lang: 'en' })
  expect(await screen.findByRole('button', { name: 'New session' })).toBeInTheDocument()
  expect(document.documentElement.lang).toBe('en')
  unmount()
  // "system" (the default) follows the system language: en-US in the test environment
  render(<App api={fakeApi()} />)
  expect(await screen.findByRole('button', { name: 'New session' })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: '切换到中文' }))
  expect(await screen.findByRole('button', { name: '新建会话' })).toBeInTheDocument()
})

test('an old defaultView cannot restore the transcript switch', async () => {
  const api = fakeApi()
  api.getSettings.mockResolvedValue({ ...DEFAULT_SETTINGS, defaultView: 'verbose' })
  api.listSessions.mockResolvedValue([{ sessionId: 's1', title: 'Probe', cwd: 'C:\\w' }])
  api.loadSession.mockResolvedValue({ sessionId: 's1', configOptions: [] })
  render(<App api={api} />)
  await userEvent.click(await screen.findByRole('button', { name: 'Probe' }))
  expect(screen.queryByRole('radiogroup', { name: 'Transcript view' })).toBeNull()
  const event = new KeyboardEvent('keydown', { key: 'o', ctrlKey: true, cancelable: true })
  window.dispatchEvent(event)
  expect(event.defaultPrevented).toBe(false)
})

test('relative times in Chinese', () => {
  const now = Date.parse('2026-11-26T12:00:00Z')
  expect(relativeTime('2026-11-26T11:59:40Z', now, 'zh')).toBe('刚刚')
  expect(relativeTime('2026-11-26T11:55:00Z', now, 'zh')).toBe('5 分钟')
  expect(relativeTime('2026-11-26T03:00:00Z', now, 'zh')).toBe('9 小时')
  expect(relativeTime('2026-11-22T12:00:00Z', now, 'zh')).toBe('4 天')
  expect(relativeTime('2026-10-01T12:00:00Z', now, 'zh')).toBe('8 周')
})

test('known mode / thinking values are translated; model names stay as agy sends them', async () => {
  render(
    <I18nProvider initial="zh">
      <Composer view={turn1View()} sessionId="s1" api={fakeApi()} queue={[]} />
    </I18nProvider>
  )
  const bar = screen.getByTestId('composer-controls')
  expect(within(bar).getByRole('button', { name: '权限模式' })).toHaveTextContent('默认')
  const model = within(bar).getByRole('button', { name: '模型' })
  expect(model).toHaveTextContent('Gemini 4 Hydrogen')
  expect(model).toHaveTextContent('高')
  await userEvent.click(within(bar).getByRole('button', { name: '权限模式' }))
  expect(screen.getByRole('menuitemradio', { name: /^自动接受编辑/ })).toBeInTheDocument()
  expect(screen.getByRole('textbox', { name: '消息' })).toHaveAttribute(
    'placeholder',
    '回复 Antigravity…'
  )
})

test('transcript chrome in Chinese: notices, working indicator, tool rows', async () => {
  let v = applyHostEvent(turn1View(), { kind: 'turn_start', text: 'go' })
  v = applyHostEvent(v, { kind: 'turn_end', result: { stopReason: 'cancelled' } })
  v = applyHostEvent(v, { kind: 'turn_start', text: 'again' })
  render(
    <I18nProvider initial="zh">
      <Chat view={v} api={fakeApi()} />
    </I18nProvider>
  )
  expect(screen.getByText('已中断')).toBeInTheDocument()
  expect(screen.getByLabelText('运行中')).toHaveTextContent('运行中…')
  await userEvent.click(screen.getByRole('button', { name: '执行过程' }))
  expect(screen.getByText('读取 hello.txt')).toBeInTheDocument()
})
