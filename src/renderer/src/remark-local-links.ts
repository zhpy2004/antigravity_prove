import type { Root, RootContent } from 'mdast'

// CommonMark leaves destinations containing bare spaces as text. Recover only absolute
// local drive links, leaving images, incomplete streaming output and other schemes alone.
function localLinks(value: string): RootContent[] {
  const start = /(?<!!)\[([^[\]\r\n]+)\]\((?=(?:file:\/\/\/|\/?)[a-z]:[\\/])/gi
  const parts: RootContent[] = []
  let offset = 0
  for (let match = start.exec(value); match; match = start.exec(value)) {
    const from = start.lastIndex
    let end = from
    let depth = 1
    for (; end < value.length; end++) {
      const c = value[end]
      if (/[\r\n<>"|]/.test(c)) break
      if (c === '(') depth++
      if (c === ')' && --depth === 0) break
    }
    start.lastIndex = end + 1
    if (depth !== 0) continue
    const url = value.slice(from, end)
    if (!url.includes(' ')) continue
    if (match.index > offset) parts.push({ type: 'text', value: value.slice(offset, match.index) })
    parts.push({ type: 'link', url, children: [{ type: 'text', value: match[1] }] })
    offset = end + 1
  }
  if (offset && offset < value.length) parts.push({ type: 'text', value: value.slice(offset) })
  return parts
}

/** Fix only unparsed prose. Never enable raw HTML or rewrite code or existing links. */
export function remarkLocalLinks() {
  return (tree: Root, file: { value: unknown }): void => {
    const source = String(file.value)
    function visit(children: RootContent[]): void {
      for (let i = 0; i < children.length; i++) {
        const node = children[i]
        if (node.type === 'html' && /^<br\s*\/?>$/i.test(node.value)) {
          children[i] = { type: 'break' }
        } else if (node.type === 'text' && node.value.includes('](')) {
          // Markdown has already unescaped literal examples such as \[label](...).
          const raw = source.slice(node.position?.start.offset, node.position?.end.offset)
          if (raw.includes('\\[')) continue
          const parts = localLinks(node.value)
          if (parts.length) {
            children.splice(i, 1, ...parts)
            i += parts.length - 1
          }
        } else if ('children' in node && node.type !== 'link' && node.type !== 'linkReference') {
          visit(node.children)
        }
      }
    }
    visit(tree.children)
  }
}

/** Only complete standalone tags become widgets. Never interpret examples inside code. */
export function remarkAgentEmbeds() {
  return (tree: Root, file: { value: unknown }): void => {
    if (typeof file.value !== 'string') return
    for (const [index, node] of tree.children.entries()) {
      if ((node.type !== 'html' && node.type !== 'paragraph') || !node.position) continue
      const raw = file.value.slice(node.position.start.offset, node.position.end.offset).trim()
      const match =
        /^<agent-embed\s+src=(["'])(file:\/\/\/[^"'<>\r\n]+\.html?)\1\s*(?:\/>|>\s*<\/agent-embed>)$/i.exec(
          raw
        )
      if (match)
        tree.children[index] = {
          type: 'paragraph',
          children: [
            {
              type: 'link',
              url: 'agy-embed:' + match[2],
              children: [{ type: 'text', value: 'HTML' }]
            }
          ]
        }
    }
  }
}
