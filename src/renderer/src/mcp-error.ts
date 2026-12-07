import { dictionaries, type MessageKey, type Translate } from './i18n'

export function mcpError(e: unknown, t: Translate): string {
  const code = String(e).match(/\bMCP_[A-Z_]+\b/)?.[0]
  return code && Object.hasOwn(dictionaries.en, code) ? t(code as MessageKey) : t('appMcpFailed')
}
