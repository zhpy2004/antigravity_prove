import Prism from 'prismjs'
import 'prismjs/components/prism-markup'
import 'prismjs/components/prism-css'
import 'prismjs/components/prism-c'
import 'prismjs/components/prism-cpp'
import 'prismjs/components/prism-go'
import 'prismjs/components/prism-rust'
import 'prismjs/components/prism-typescript'
import 'prismjs/components/prism-jsx'
import 'prismjs/components/prism-tsx'
import 'prismjs/components/prism-json'
import 'prismjs/components/prism-python'
import 'prismjs/components/prism-bash'
import 'prismjs/components/prism-yaml'
import 'prismjs/components/prism-sql'
import 'prismjs/components/prism-diff'

// React owns the code nodes, including line anchors and diff highlights.
Prism.manual = true
const aliases: Record<string, string> = {
  mjs: 'js',
  cjs: 'js',
  mts: 'ts',
  cts: 'ts',
  py: 'python',
  sh: 'bash',
  rs: 'rust',
  h: 'c',
  cc: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  hh: 'cpp',
  hxx: 'cpp',
  htm: 'markup',
  patch: 'diff'
}
const ink: Record<string, string> = {
  keyword: 'keyword',
  builtin: 'keyword',
  boolean: 'keyword',
  tag: 'keyword',
  atrule: 'keyword',
  rule: 'keyword',
  directive: 'keyword',
  'directive-hash': 'keyword',
  coord: 'keyword',
  string: 'value',
  'attr-value': 'value',
  number: 'value',
  'inserted-sign': 'value',
  'deleted-sign': 'del',
  function: 'name',
  'function-definition': 'name',
  'class-name': 'name',
  property: 'name',
  selector: 'name',
  'attr-name': 'name',
  key: 'name',
  macro: 'name',
  comment: 'comment'
}

export function codePainter(text: string, lang: string) {
  const key = lang.toLowerCase()
  const language = Object.hasOwn(aliases, key) ? aliases[key] : key
  if (
    text.length > 64 * 1024 ||
    !Object.hasOwn(Prism.languages, language) ||
    typeof Prism.languages[language] !== 'object'
  )
    return (start?: number, end?: number) => text.slice(start, end)
  const runs: { start: number; end: number; color?: string }[] = []
  let offset = 0
  function visit(token: Prism.TokenStream, color?: string): void {
    if (Array.isArray(token)) {
      for (const child of token) visit(child, color)
    } else if (typeof token === 'string') {
      if (!token.length) return
      const prev = runs.at(-1)
      if (prev && prev.color === color) prev.end += token.length
      else runs.push({ start: offset, end: offset + token.length, color })
      offset += token.length
    } else {
      visit(token.content, ink[token.type] ?? color)
    }
  }
  visit(Prism.tokenize(text, Prism.languages[language]))
  return (start = 0, end = text.length) =>
    runs.flatMap((run) => {
      if (run.start >= end || run.end <= start) return []
      const token = text.slice(Math.max(start, run.start), Math.min(end, run.end))
      return [
        run.color ? (
          <span key={run.start} className={'code-' + run.color}>
            {token}
          </span>
        ) : (
          token
        )
      ]
    })
}
