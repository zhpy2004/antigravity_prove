import Prism from 'prismjs'
import 'prismjs/components/prism-typescript'
import 'prismjs/components/prism-jsx'
import 'prismjs/components/prism-tsx'
import 'prismjs/components/prism-json'
import 'prismjs/components/prism-python'
import 'prismjs/components/prism-bash'

// React owns the code nodes, including line anchors and diff highlights.
Prism.manual = true
const aliases: Record<string, string> = {
  mjs: 'js',
  cjs: 'js',
  mts: 'ts',
  cts: 'ts',
  py: 'python',
  sh: 'bash'
}
const ink: Record<string, string> = {
  keyword: 'keyword',
  builtin: 'keyword',
  boolean: 'keyword',
  tag: 'keyword',
  atrule: 'keyword',
  string: 'value',
  'attr-value': 'value',
  number: 'value',
  function: 'name',
  'class-name': 'name',
  property: 'name',
  selector: 'name',
  comment: 'comment'
}

export function codePainter(text: string, lang: string) {
  const language = Object.hasOwn(aliases, lang) ? aliases[lang] : lang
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
      runs.push({ start: offset, end: offset + token.length, color })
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
