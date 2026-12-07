import { createServer } from 'node:http'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js'
import type {
  OAuthClientInformationMixed,
  OAuthTokens
} from '@modelcontextprotocol/sdk/shared/auth.js'
import type { McpDraft } from '../shared/managed-mcp'

interface Storage {
  isEncryptionAvailable(): boolean
  encryptString(text: string): Buffer
  decryptString(data: Buffer): string
}
interface Grants {
  client?: OAuthClientInformationMixed
  tokens?: OAuthTokens
  port?: number
}
export interface OAuthOptions {
  dir: string
  storage: Storage
  open: (url: string) => Promise<void>
}
const key = (s: McpDraft): string =>
  createHash('sha256')
    .update(JSON.stringify([s.id, s.command, s.clientId]))
    .digest('hex')
export function forgetGrant(s: McpDraft, o: OAuthOptions): void {
  rmSync(join(o.dir, key(s)), { force: true })
}

export class McpOAuth implements OAuthClientProvider {
  private challenge = randomBytes(32).toString('hex')
  private verifier = ''
  private grants: Grants = {}
  private file: string
  private callback?: ReturnType<typeof createServer>
  private code?: Promise<string>
  private timeout?: ReturnType<typeof setTimeout>
  constructor(
    private s: McpDraft,
    private o: OAuthOptions,
    private interactive: boolean
  ) {
    this.file = join(o.dir, key(s))
    try {
      if (existsSync(this.file))
        this.grants = JSON.parse(o.storage.decryptString(readFileSync(this.file)))
    } catch {
      throw new Error('MCP_STORAGE')
    }
  }
  private persist(): void {
    if (!this.o.storage.isEncryptionAvailable()) throw new Error('MCP_STORAGE')
    mkdirSync(this.o.dir, { recursive: true })
    const tmp = this.file + '.tmp'
    writeFileSync(tmp, this.o.storage.encryptString(JSON.stringify(this.grants)), { flush: true })
    renameSync(tmp, this.file)
  }
  async start(): Promise<void> {
    if (!this.interactive) return
    if (!this.o.storage.isEncryptionAvailable()) throw new Error('MCP_STORAGE')
    const server = createServer()
    this.callback = server
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(this.grants.port ?? 0, '127.0.0.1', () => resolve())
    })
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('MCP_AUTH')
    this.grants.port = address.port
    this.code = new Promise((resolve, reject) => {
      this.timeout = setTimeout(() => reject(new Error('MCP_AUTH')), 180000)
      server.on('request', (req, res) => {
        if (!req.url?.startsWith('/callback?')) {
          res.writeHead(400)
          res.end()
          return
        }
        const url = new URL(req.url, this.redirectUrl)
        if (
          req.method !== 'GET' ||
          req.headers.host !== new URL(this.redirectUrl).host ||
          url.pathname !== '/callback' ||
          url.searchParams.get('state') !== this.challenge
        ) {
          res.writeHead(400)
          res.end()
          return
        }
        const code = url.searchParams.get('code')
        res.writeHead(code ? 200 : 400, {
          'Content-Type': 'text/plain',
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer'
        })
        res.end(code ? 'Return to Antigravity Desktop.' : 'Authorization cancelled.')
        if (code) resolve(code)
        else reject(new Error('MCP_AUTH'))
      })
    })
    void this.code.catch(() => {})
  }
  close(): void {
    clearTimeout(this.timeout)
    this.callback?.close()
    this.callback?.closeAllConnections()
  }
  get redirectUrl(): string {
    return 'http://127.0.0.1:' + (this.grants.port ?? 0) + '/callback'
  }
  get clientMetadata(): OAuthClientProvider['clientMetadata'] {
    return {
      client_name: 'Antigravity Desktop',
      redirect_uris: [this.redirectUrl],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none'
    }
  }
  state(): string {
    return this.challenge
  }
  clientInformation(): OAuthClientInformationMixed | undefined {
    return this.grants.client ?? (this.s.clientId ? { client_id: this.s.clientId } : undefined)
  }
  saveClientInformation(client: OAuthClientInformationMixed): void {
    if (this.s.clientId && client.client_id !== this.s.clientId) throw new Error('MCP_AUTH')
    this.grants.client = client
    this.persist()
  }
  tokens(): OAuthTokens | undefined {
    return this.grants.tokens
  }
  saveTokens(tokens: OAuthTokens): void {
    this.grants.tokens = tokens
    this.persist()
  }
  async redirectToAuthorization(url: URL): Promise<void> {
    if (
      !this.interactive ||
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.searchParams.get('state') !== this.challenge ||
      url.searchParams.get('redirect_uri') !== this.redirectUrl ||
      url.searchParams.get('code_challenge_method') !== 'S256'
    )
      throw new Error('MCP_AUTH')
    await this.o.open(url.href)
  }
  authorizationCode(): Promise<string> {
    if (!this.code) throw new Error('MCP_AUTH')
    return this.code
  }
  saveCodeVerifier(s: string): void {
    this.verifier = s
  }
  codeVerifier(): string {
    return this.verifier
  }
  invalidateCredentials(scope: 'all' | 'client' | 'tokens' | 'verifier' | 'discovery'): void {
    if (scope === 'client' || scope === 'all') delete this.grants.client
    if (scope === 'tokens' || scope === 'all') delete this.grants.tokens
    if (scope === 'verifier' || scope === 'all') this.verifier = ''
    this.persist()
  }
}
