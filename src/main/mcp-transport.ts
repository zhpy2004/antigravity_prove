import type { Transport, TransportSendOptions } from '@modelcontextprotocol/sdk/shared/transport.js'
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js'
import { StreamableHTTPError } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

import { appCapabilities } from './mcp-apps'
import { version as appVersion } from '../../package.json'

const version = '2026-07-28'
const probeId = 'desktop-discover'
export const clientInfo = { name: 'antigravity-desktop', version: appVersion }
const metadata = {
  'io.modelcontextprotocol/protocolVersion': version,
  'io.modelcontextprotocol/clientInfo': clientInfo,
  'io.modelcontextprotocol/clientCapabilities': appCapabilities
}

export function versionHeaders(init: RequestInit): Headers {
  const headers = new Headers(init.headers)
  if (typeof init.body !== 'string' || !init.body.startsWith('{')) return headers
  const msg = JSON.parse(init.body)
  if (msg.params?._meta?.['io.modelcontextprotocol/protocolVersion'] !== version) return headers
  headers.set('MCP-Protocol-Version', version)
  headers.set('Mcp-Method', msg.method)
  const name = msg.params.name ?? msg.params.uri
  if (typeof name === 'string') {
    const encode = /[^ -~]/.test(name) || name.trim() !== name || /^=\?base64\?.*\?=$/.test(name)
    headers.set(
      'Mcp-Name',
      encode ? '=?base64?' + Buffer.from(name).toString('base64') + '?=' : name
    )
  }
  return headers
}

// Adapt the SDK's session handshake to a stateless upstream when discovery succeeds.
// Only discovery can fall back. A tool call is never retried under another version.
export class NegotiatedTransport implements Transport {
  onmessage?: Transport['onmessage']
  onerror?: Transport['onerror']
  onclose?: Transport['onclose']
  private modern = false
  private probe?: (message: JSONRPCMessage | undefined) => void
  constructor(private inner: Transport) {}
  async start(): Promise<void> {
    this.inner.onclose = () => this.onclose?.()
    this.inner.onerror = (e) => this.onerror?.(e)
    this.inner.onmessage = (msg, extra) => {
      if ('id' in msg && msg.id === probeId) {
        this.probe?.(msg)
        return
      }
      this.onmessage?.(msg, extra)
    }
    await this.inner.start()
  }
  setProtocolVersion(v: string): void {
    this.inner.setProtocolVersion?.(this.modern ? version : v)
  }
  async close(): Promise<void> {
    this.probe?.(undefined)
    await this.inner.close()
  }
  async send(message: JSONRPCMessage, options?: TransportSendOptions): Promise<void> {
    if (!('method' in message)) return this.inner.send(message, options)
    if (message.method === 'initialize' && 'id' in message) {
      const response = new Promise<JSONRPCMessage | undefined>((resolve) => {
        this.probe = resolve
      })
      const timer = setTimeout(() => this.probe?.(undefined), 1800)
      try {
        try {
          await this.inner.send({
            jsonrpc: '2.0',
            id: probeId,
            method: 'server/discover',
            params: { _meta: metadata }
          })
        } catch (e) {
          if (
            !(e instanceof StreamableHTTPError) ||
            !e.code ||
            e.code < 400 ||
            e.code >= 500 ||
            [401, 403, 429].includes(e.code) ||
            e.message.includes('-32022')
          )
            throw e
          this.probe?.(undefined)
        }
        const msg = await response
        if (msg && 'error' in msg && msg.error.code === -32022) throw new Error('MCP_VERSION')
        if (msg && 'result' in msg && Array.isArray(msg.result.supportedVersions)) {
          if (!msg.result.supportedVersions.includes(version)) throw new Error('MCP_VERSION')
          this.modern = true
          // This is the SDK-facing compatibility boundary, never sent to the server.
          this.onmessage?.({
            jsonrpc: '2.0',
            id: message.id,
            result: {
              protocolVersion: '2025-11-25',
              capabilities: msg.result.capabilities ?? {},
              serverInfo: msg.result._meta?.['io.modelcontextprotocol/serverInfo'] ?? {
                name: 'MCP',
                version
              },
              instructions: msg.result.instructions
            }
          })
          return
        }
      } finally {
        clearTimeout(timer)
        this.probe = undefined
      }
    }
    if (!this.modern) return this.inner.send(message, options)
    if (message.method === 'notifications/initialized') return
    const params = { ...message.params, _meta: { ...message.params?._meta, ...metadata } }
    await this.inner.send({ ...message, params }, options)
  }
}
