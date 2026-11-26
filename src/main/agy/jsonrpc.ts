import { StringDecoder } from 'node:string_decoder'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- untyped JSON-RPC params
export type ServerRequestHandler = (method: string, params: any) => Promise<unknown>

export class RpcError extends Error {
  constructor(
    message: string,
    public code: number,
    public data?: unknown
  ) {
    super(message)
    this.name = 'RpcError'
  }
}

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void }
type Id = number | string

/**
 * Newline-delimited, bidirectional JSON-RPC 2.0 peer over a pair of streams
 * (agy's stdout → input, agy's stdin ← output).
 */
export class JsonRpcPeer {
  private nextId = 1
  private pending = new Map<Id, Pending>()
  private closedError: Error | null = null
  private buf = ''
  private decoder = new StringDecoder('utf8')
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- untyped JSON-RPC params
  private notificationCbs: ((method: string, params: any) => void)[] = []
  private requestHandler: ServerRequestHandler | null = null

  constructor(
    input: NodeJS.ReadableStream,
    private output: NodeJS.WritableStream
  ) {
    // Decode with StringDecoder so a multi-byte char split across chunks is
    // reassembled instead of turning into U+FFFD.
    input.on('data', (chunk: Buffer | string) => {
      this.buf += typeof chunk === 'string' ? chunk : this.decoder.write(chunk)
      this.drain()
    })
    input.on('end', () => {
      this.buf += this.decoder.end()
      this.drain()
    })
  }

  request<T = unknown>(method: string, params?: unknown): Promise<T> {
    if (this.closedError) return Promise.reject(this.closedError)
    const id = this.nextId++
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject })
      this.write({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) })
    })
  }

  notify(method: string, params?: unknown): void {
    if (this.closedError) return
    this.write({ jsonrpc: '2.0', method, ...(params === undefined ? {} : { params }) })
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- untyped JSON-RPC params
  onNotification(cb: (method: string, params: any) => void): void {
    this.notificationCbs.push(cb)
  }

  onRequest(handler: ServerRequestHandler): void {
    this.requestHandler = handler
  }

  closeWithError(err: Error): void {
    if (this.closedError) return
    this.closedError = err
    const all = [...this.pending.values()]
    this.pending.clear()
    for (const p of all) p.reject(err)
  }

  private write(msg: unknown): void {
    try {
      this.output.write(JSON.stringify(msg) + '\n')
    } catch {
      // Stream already destroyed; the exit path will reject pending requests.
    }
  }

  private drain(): void {
    let i: number
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i).trim()
      this.buf = this.buf.slice(i + 1)
      if (line) this.handleLine(line)
    }
  }

  private handleLine(line: string): void {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- parsed wire message, checked below
    let msg: any
    try {
      msg = JSON.parse(line)
    } catch {
      return // non-JSON noise on stdout: ignore
    }
    if (!msg || typeof msg !== 'object') return
    const hasId = msg.id !== undefined && msg.id !== null
    if (typeof msg.method === 'string') {
      if (hasId) void this.handleRequest(msg.id, msg.method, msg.params)
      else for (const cb of this.notificationCbs) cb(msg.method, msg.params)
      return
    }
    if (hasId) {
      const p = this.pending.get(msg.id)
      if (!p) return
      this.pending.delete(msg.id)
      if (msg.error)
        p.reject(
          new RpcError(
            String(msg.error.message ?? 'error'),
            Number(msg.error.code ?? -32603),
            msg.error.data
          )
        )
      else p.resolve(msg.result)
    }
  }

  private async handleRequest(id: Id, method: string, params: unknown): Promise<void> {
    if (!this.requestHandler) {
      this.write({
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${method}` }
      })
      return
    }
    try {
      const result = await this.requestHandler(method, params)
      this.write({ jsonrpc: '2.0', id, result: result ?? null })
    } catch (e) {
      this.write({
        jsonrpc: '2.0',
        id,
        error: { code: -32603, message: e instanceof Error ? e.message : String(e) }
      })
    }
  }
}
