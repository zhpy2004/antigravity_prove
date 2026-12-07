import {
  AppBridge,
  PostMessageTransport,
  McpUiHostStylesSchema
} from '@modelcontextprotocol/ext-apps/app-bridge'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import type { AgyApi } from '../../shared/ipc-contract'
import type { McpAppAction, McpAppResult, McpAppCard, McpAppEntry } from '../../shared/extensions'
import { replaceAppReference } from './plugins/references-store'

type Options = {
  api: AgyApi
  sessionId: string
  card: McpAppCard
  surface?: McpAppEntry['surface']
  view: NonNullable<McpAppResult['view']>
  node: HTMLIFrameElement
  version: string
  fail: () => void
  showFile: (path: string) => void
}
const messageMeta = 'com.google.antigravity/message'
const toggle = z.object({
  method: z.literal('com.google.antigravity/toggle-aux-pane'),
  params: z.object({ tabType: z.literal('fileView'), uri: z.string() })
})
function hostTheme(dark: boolean, inline: boolean): Parameters<AppBridge['setHostContext']>[0] {
  const styles = getComputedStyle(document.documentElement)
  const css = (key: string): string => styles.getPropertyValue('--' + key).trim()
  return {
    theme: dark ? ('dark' as const) : ('light' as const),
    displayMode: 'inline' as const,
    platform: 'web' as const,
    locale: document.documentElement.lang || navigator.language,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    ...(inline ? { containerDimensions: { maxHeight: 800 } } : {}),
    styles: McpUiHostStylesSchema.parse({
      variables: {
        '--color-background-primary': css('bg'),
        '--color-background-secondary': css('bg-2'),
        '--color-background-tertiary': css('surface-2'),
        '--color-text-primary': css('text'),
        '--color-text-secondary': css('muted'),
        '--color-text-tertiary': css('faint'),
        '--color-text-info': css('accent'),
        '--color-text-danger': css('danger'),
        '--color-text-success': css('ok'),
        '--color-text-warning': css('warn'),
        '--color-border-primary': css('border-strong'),
        '--color-border-secondary': css('border'),
        '--font-sans': css('font'),
        '--font-mono': css('mono'),
        '--border-radius-md': css('radius'),
        '--border-radius-lg': css('radius-lg')
      }
    })
  }
}
export function connectApp({
  api,
  sessionId,
  card,
  surface,
  view,
  node,
  version,
  fail,
  showFile
}: Options): () => void {
  const target = node.contentWindow
  if (!target) throw Error('Frame unavailable')
  let live = true
  const id = view.id ?? card.id
  const query = async (a: McpAppAction): Promise<McpAppResult> => {
    if (!live) throw Error('Closed')
    const r = await api.mcpApp(sessionId, a)
    if (!live) throw Error('Closed')
    return r
  }
  const media = matchMedia('(prefers-color-scheme: dark)')
  const bridge = new AppBridge(
    null,
    { name: 'Antigravity Desktop', version },
    {
      serverTools: {},
      openLinks: {},
      ...(surface === 'global'
        ? {}
        : { message: { text: {} }, updateModelContext: { text: {}, resourceLink: {} } })
    },
    { hostContext: hostTheme(media.matches, !surface) }
  )
  const theme = (): void => bridge.setHostContext(hostTheme(media.matches, !surface))
  media.addEventListener('change', theme)
  bridge.oncalltool = async (p) => {
    const r = await query({ kind: 'call', id, name: p.name, args: p.arguments ?? {} })
    if (!r.result) throw Error('Request denied')
    return r.result as CallToolResult
  }
  bridge.onopenlink = async ({ url }) => {
    try {
      await query({ kind: 'link', url, id })
      return {}
    } catch {
      return { isError: true }
    }
  }
  if (surface !== 'global') {
    bridge.onmessage = async (p, extra) => {
      if (!p.content.length || p.content.some((b) => b.type !== 'text')) return { isError: true }
      const meta = extra._meta?.[messageMeta] as { target?: unknown } | undefined
      if (meta?.target !== undefined && meta.target !== 'new') return { isError: true }
      const fresh = meta?.target === 'new'
      try {
        const r = await query({
          kind: 'message',
          id,
          text: p.content.map((b) => (b.type === 'text' ? b.text : '')).join('\n'),
          newConversation: fresh
        })
        return fresh ? { _meta: { [messageMeta]: { conversationId: r.conversationId } } } : {}
      } catch {
        return { isError: true }
      }
    }
    bridge.onupdatemodelcontext = async (p) => {
      if (p.structuredContent !== undefined)
        throw Error('Only text and resource links are supported')
      const r = await query({ kind: 'context', id, blocks: p.content ?? [] })
      if (r.context === undefined) throw Error('Context rejected')
      replaceAppReference(sessionId, id, card.server + ' · ' + card.tool, r.context)
      return {}
    }
    bridge.setRequestHandler(toggle, async ({ params }) => {
      try {
        const r = await query({ kind: 'file', id, url: params.uri })
        if (!r.file) return { isError: true }
        showFile(r.file)
        return {}
      } catch {
        return { isError: true }
      }
    })
  }
  if (!surface)
    bridge.onsizechange = ({ height }) => {
      if (live && typeof height === 'number' && Number.isFinite(height))
        node.style.height = Math.min(800, Math.max(32, Math.ceil(height))) + 'px'
    }
  let off: (() => void) | undefined
  bridge.oninitialized = () => {
    if (surface === 'aux_pane' && !off) {
      let chain = Promise.resolve(),
        revision = 0
      const sync = (): void => {
        chain = chain
          .then(async () => {
            const { update } = await query({ kind: 'sync', id, revision })
            if (!update || update.revision <= revision || !live) return
            revision = update.revision
            await bridge.sendToolInput({ arguments: update.input })
            if (live && update.result) await bridge.sendToolResult(update.result as CallToolResult)
          })
          .catch(() => {
            if (live) fail()
          })
      }
      off = api.onEvent((e) => {
        if (
          e.sessionId === sessionId &&
          ((e.type === 'host' && e.event.kind === 'turn_end') ||
            (e.type === 'update' && e.update.sessionUpdate === 'tool_call_update'))
        )
          sync()
      })
      sync()
    }
    void bridge
      .sendToolInput({ arguments: view.input })
      .then(() => {
        if (live && view.result) return bridge.sendToolResult(view.result as CallToolResult)
        return undefined
      })
      .catch(() => {
        if (live) fail()
      })
  }
  void bridge
    .connect(new PostMessageTransport(target, target))
    .then(() => {
      if (live) node.src = view.url
    })
    .catch(() => {
      if (live) fail()
    })
  return () => {
    live = false
    off?.()
    media.removeEventListener('change', theme)
    void bridge.close().catch(() => {})
  }
}
