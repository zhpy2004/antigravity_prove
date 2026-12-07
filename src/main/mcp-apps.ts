import { isDeepStrictEqual } from 'node:util'
import { randomUUID } from 'node:crypto'
import {
  getToolUiResourceUri,
  isToolVisibilityAppOnly,
  isToolVisibilityModelOnly,
  RESOURCE_MIME_TYPE
} from '@modelcontextprotocol/ext-apps/app-bridge'
import type { Tool } from '@modelcontextprotocol/sdk/types.js'
import type { McpAppAction, McpAppCard, McpAppResult, McpAppEntry } from '../shared/extensions'
import { maskText } from './mcp-mask'
import { widgetDomains, type WidgetPreview } from './widget-preview'

type Data = Record<string, unknown>
type AppRun = {
  card: McpAppCard
  uri: string
  input: Data
  result?: Data
  revision?: number
  opened: boolean
  surface?: McpAppEntry['surface']
  pending: Set<AbortController>
}
export type AppHost = {
  message: (text: string, fresh: boolean, live: () => boolean) => Promise<string>
  link: (url: string) => Promise<void>
  file: (url: string) => Promise<string>
}
function appResult(result: Data): Data | undefined {
  return Buffer.byteLength(JSON.stringify(result)) <= 1024 * 1024 ? result : undefined
}
const object = (value: unknown): value is Data =>
  !!value && typeof value === 'object' && !Array.isArray(value)
const denied = (): never => {
  throw Error('MCP_APP_DENIED')
}
export const appCapabilities = {
  extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: [RESOURCE_MIME_TYPE] } }
}

/** One instance per live server connection. Index only tools actually advertised on that connection. */
export class McpApps {
  private tools = new Map<string, { uri?: string; model: boolean; app: boolean }>()
  private runs = new Map<string, AppRun>()
  private launches = new Map<string, McpAppEntry>()
  private panels = new Map<string, AppRun>()
  private drop(run: AppRun): void {
    run.opened = false
    for (const c of run.pending) c.abort()
    run.pending.clear()
  }
  entries(): McpAppEntry[] {
    return [...this.launches.values()]
  }
  owns(id: string): boolean {
    return this.launches.has(id) || this.runs.has(id) || this.panels.has(id)
  }
  constructor(
    private server: string,
    private disabled: string[]
  ) {}
  clear(): void {
    for (const r of [...this.runs.values(), ...this.panels.values()]) this.drop(r)
    this.panels.clear()
    this.launches.clear()
    this.tools.clear()
    this.runs.clear()
  }
  index(tools: Tool[], first: boolean): Tool[] {
    if (first) {
      this.tools.clear()
      this.launches.clear()
    }
    const visible: Tool[] = []
    for (const tool of tools) {
      if (!tool || typeof tool.name !== 'string' || this.disabled.includes(tool.name)) continue
      let uri: string | undefined
      try {
        uri = getToolUiResourceUri(tool)
      } catch {
        /* bad metadata cannot grant a view */
      }
      if (uri && (!/^ui:\/\/[^\s]+$/.test(uri) || uri.length > 2048)) uri = undefined
      const model = !isToolVisibilityAppOnly(tool)
      if (this.tools.size >= 2048 && !this.tools.has(tool.name)) denied()
      this.tools.set(tool.name, { uri, model, app: !isToolVisibilityModelOnly(tool) })
      const ext = tool._meta?.['com.google.antigravity/ui']
      if (uri && object(ext) && Array.isArray(ext.entrypoints)) {
        const seen = new Set<string>()
        for (const e of ext.entrypoints.slice(0, 16)) {
          if (!object(e) || (e.type !== 'aux_pane' && e.type !== 'global') || seen.has(e.type))
            continue
          seen.add(e.type)
          const id = randomUUID()
          this.launches.set(id, {
            id,
            server: this.server,
            tool: tool.name,
            surface: e.type,
            title:
              typeof e.title === 'string' && e.title.trim()
                ? e.title.trim().slice(0, 80)
                : tool.name
          })
        }
      }
      if (model) visible.push(tool)
    }
    return visible
  }
  modelAllowed(name: string): boolean {
    return !this.disabled.includes(name) && this.tools.get(name)?.model === true
  }
  capture(name: string, input: unknown, result: Data): void {
    const cap = this.tools.get(name)
    if (
      !cap?.uri ||
      !cap.model ||
      result.isError ||
      Buffer.byteLength(JSON.stringify(input ?? {})) > 1024 * 1024
    )
      return
    const args = object(input) ? input : {}
    // An already-open auxiliary pane follows the same tool without starting another instance.
    for (const panel of this.panels.values()) {
      if (
        panel.opened &&
        panel.surface === 'aux_pane' &&
        panel.card.tool === name &&
        panel.uri === cap.uri
      ) {
        panel.input = args
        panel.result = appResult(result)
        panel.revision = (panel.revision ?? 0) + 1
        return
      }
    }
    // A retried identical invocation should keep an already open frame and its local state.
    const previous = [...this.runs.values()].at(-1)
    if (
      previous?.card.tool === name &&
      previous.uri === cap.uri &&
      isDeepStrictEqual(previous.input, args) &&
      isDeepStrictEqual(previous.result, result)
    )
      return
    const id = randomUUID()
    if (this.runs.size >= 8) {
      const oldest = this.runs.keys().next().value!
      this.drop(this.runs.get(oldest)!)
      this.runs.delete(oldest)
    }
    this.runs.set(id, {
      card: { id, server: this.server, tool: name },
      uri: cap.uri,
      input: args,
      result: appResult(result),
      pending: new Set(),
      opened: false
    })
  }
  cards(): McpAppCard[] {
    return [...this.runs.values()].map((r) => r.card)
  }
  async act(
    a: Exclude<McpAppAction, { kind: 'list' }>,
    widgets: WidgetPreview,
    request: (method: string, params: Data, signal?: AbortSignal) => Promise<unknown>,
    confirm: (op: string, msg: string) => Promise<boolean>,
    live: () => boolean,
    host?: AppHost
  ): Promise<McpAppResult> {
    if (!live()) return denied()
    if (a.kind === 'launch') {
      const entry = this.launches.get(a.id)
      if (!entry || this.panels.size >= 24) return denied()
      const uri = this.tools.get(entry.tool)?.uri
      if (
        !uri ||
        !(await confirm('mcpAppCall', [this.server, entry.tool, '{}'].join('\n'))) ||
        !live() ||
        this.launches.get(a.id) !== entry
      )
        return denied()
      const result = await request('tools/call', { name: entry.tool, arguments: {} })
      if (
        !live() ||
        this.launches.get(a.id) !== entry ||
        !object(result) ||
        result.isError ||
        this.panels.size >= 24
      )
        return denied()
      const id = randomUUID()
      this.panels.set(id, {
        card: { id, server: this.server, tool: entry.tool },
        uri,
        input: {},
        surface: entry.surface,
        result: appResult(result),
        opened: false,
        pending: new Set()
      })
      try {
        return await this.act({ kind: 'open', id }, widgets, request, confirm, live, host)
      } catch (e) {
        this.panels.delete(id)
        throw e
      }
    }
    const run = this.runs.get(a.id) ?? this.panels.get(a.id)
    if (!run) return denied()
    if (a.kind === 'close') {
      this.drop(run)
      this.panels.delete(a.id)
      return {}
    }
    const valid = (): boolean =>
      live() &&
      (this.runs.get(a.id) ?? this.panels.get(a.id)) === run &&
      this.tools.get(run.card.tool)?.uri === run.uri
    if (!valid() || run.pending.size >= 24 || (a.kind !== 'open' && !run.opened)) return denied()
    if (a.kind === 'sync') {
      if (run.surface !== 'aux_pane') return denied()
      const revision = run.revision ?? 0
      return revision > a.revision
        ? { update: { revision, input: run.input, result: run.result } }
        : {}
    }
    const controller = new AbortController()
    const active = (): boolean => !controller.signal.aborted && valid()
    const check = (): void => {
      if (!active()) denied()
    }
    const ask = async (op: string, detail: string): Promise<void> => {
      check()
      if (!(await confirm(op, [this.server, run.card.tool, detail].join('\n')))) denied()
      check()
    }
    run.pending.add(controller)
    try {
      if (a.kind === 'open') {
        await ask('resource', maskText(run.uri))
        const data = await request('resources/read', { uri: run.uri }, controller.signal)
        check()
        if (!object(data) || !Array.isArray(data.contents)) return denied()
        const item = data.contents.find(
          (x) => object(x) && x.uri === run.uri && x.mimeType === RESOURCE_MIME_TYPE
        )
        if (typeof item?.text !== 'string') return denied()
        const domains = widgetDomains(item._meta?.ui?.csp)
        const grants = Object.entries(domains)
          .filter(([, v]) => v.length)
          .map(([k, v]) => k + ': ' + v.join(', '))
        if (grants.length) await ask('mcpAppNetwork', grants.join('\n'))
        const url = widgets.publish(item.text, domains)
        run.opened = true
        return {
          view: {
            id: a.id,
            url,
            input: run.input,
            result: run.result,
            border: item._meta?.ui?.prefersBorder !== false
          }
        }
      }
      if (a.kind === 'link') {
        if (!host || typeof a.url !== 'string' || a.url.length > 2048) return denied()
        const u = new URL(a.url)
        if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) return denied()
        await ask('mcpAppLink', maskText(u.href))
        await host.link(u.href)
        return {}
      }
      if (a.kind === 'file') {
        if (
          !host ||
          run.surface === 'global' ||
          typeof a.url !== 'string' ||
          a.url.length > 4096 ||
          !/^file:\/\/\//i.test(a.url)
        )
          return denied()
        const file = await host.file(a.url)
        await ask('mcpAppFile', file)
        return { file }
      }
      if (a.kind === 'message') {
        if (
          !host ||
          run.surface === 'global' ||
          typeof a.text !== 'string' ||
          !a.text.trim() ||
          a.text.length > 8000
        )
          return denied()
        await ask(a.newConversation === true ? 'mcpAppNew' : 'mcpAppMessage', a.text)
        return {
          conversationId: await host.message(
            '[' + this.server + ' · ' + run.card.tool + ']\n' + a.text,
            a.newConversation === true,
            active
          )
        }
      }
      if (a.kind === 'context') {
        if (
          run.surface === 'global' ||
          !Array.isArray(a.blocks) ||
          a.blocks.length > 20 ||
          JSON.stringify(a.blocks).length > 16000
        )
          return denied()
        if (a.blocks.length === 0) return { context: '' }
        const parts: string[] = []
        for (const b of a.blocks) {
          if (!object(b)) return denied()
          if (b.type === 'text' && typeof b.text === 'string') parts.push(b.text)
          else if (
            b.type === 'resource_link' &&
            typeof b.uri === 'string' &&
            b.uri.length <= 2048 &&
            !/[\r\n]/.test(b.uri)
          ) {
            await ask('resource', maskText(b.uri))
            const data = await request('resources/read', { uri: b.uri }, controller.signal)
            check()
            if (!object(data) || !Array.isArray(data.contents)) return denied()
            const item = data.contents.find(
              (x) => object(x) && x.uri === b.uri && typeof x.text === 'string'
            )
            if (!item || item.text.length > 16000) return denied()
            parts.push(maskText(b.uri) + '\n' + item.text)
          } else return denied()
        }
        const context = parts.join('\n')
        if (context.length > 16000) return denied()
        await ask('mcpAppContext', context)
        return { context }
      }
      if (
        a.kind !== 'call' ||
        typeof a.name !== 'string' ||
        !this.tools.get(a.name)?.app ||
        !object(a.args)
      )
        return denied()
      const body = JSON.stringify(a.args)
      if (body.length > 16384) return denied()
      await ask('mcpAppCall', a.name + '\n' + maskText(body))
      if (!this.tools.get(a.name)?.app) return denied()
      const result = await request(
        'tools/call',
        { name: a.name, arguments: a.args },
        controller.signal
      )
      check()
      if (!object(result) || !appResult(result)) return denied()
      return { result }
    } finally {
      run.pending.delete(controller)
    }
  }
}
