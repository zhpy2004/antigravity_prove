import { useMemo, useState } from 'react'
import type { AgyApi } from '../../../shared/ipc-contract'
import { contextBreakdown, contextPercent } from '../../../shared/context-estimate'
import type { ContextPart } from '../../../shared/context-estimate'
import { formatExact, formatTokens } from '../../../shared/format'
import type { TranscriptItem } from '../../../shared/types'
import { CollapsiblePanel } from './CollapsiblePanel'
import { Icon } from './Icon'
import { useI18n } from '../i18n'
import type { MessageKey } from '../i18n'

const PART_LABEL: Record<ContextPart, MessageKey> = {
  user: 'ctxUser',
  agent: 'ctxAgent',
  tools: 'ctxTools',
  host: 'ctxHost',
  system: 'ctxSystem',
  used: 'ctxUsed',
  unused: 'ctxUnused'
}

/**
 * Exact values: agy's usage_update `used` / `size` (so the used share and the unused space).
 * Estimated values: how `used` splits across you / agent / tools / host tools, computed from
 * the transcript in memory (~4 ASCII chars or ~1.5 other chars per token). The remainder
 * includes system instructions, tool definitions, unobserved content and estimation error.
 */
/** Shared context breakdown body rendered lazily when the card or title-bar popover is open. */
export function ContextDetails({
  usage,
  items = [],
  sessionId,
  api,
  onCompact
}: {
  usage: { used: number; size: number } | null
  items?: TranscriptItem[]
  sessionId: string
  api: AgyApi
  onCompact?: () => void
}): React.JSX.Element {
  const { t } = useI18n()
  const pct = contextPercent(usage)
  const breakdown = useMemo(() => (usage ? contextBreakdown(items, usage) : null), [items, usage])
  const level = pct !== null && pct >= 90 ? ' danger' : pct !== null && pct >= 70 ? ' warn' : ''
  return (
    <>
      {usage && breakdown ? (
        <>
          <div className={`context-bar${level}`} aria-hidden="true">
            {breakdown.parts
              .filter((p) => p.tokens > 0)
              .map((p) => (
                <span key={p.part} className={`seg seg-${p.part}`} style={{ flexGrow: p.tokens }} />
              ))}
          </div>
          <ul className="context-parts">
            {breakdown.parts
              .filter((p) => p.tokens > 0 || p.part === 'unused')
              .map((p) => (
                <li key={p.part} title={`${formatExact(p.tokens)} tokens`}>
                  <span className={`dot dot-${p.part}`} aria-hidden="true" />
                  <span className="part-name">{t(PART_LABEL[p.part])}</span>
                  <span className="part-num">
                    {formatTokens(p.tokens)} · {p.pct}%
                  </span>
                </li>
              ))}
          </ul>
          <div className="context-numbers">
            <span title={`${formatExact(usage.used)} / ${formatExact(usage.size)} tokens`}>
              {t('tokens', { used: formatTokens(usage.used), size: formatTokens(usage.size) })}
            </span>
          </div>
        </>
      ) : (
        <div>—</div>
      )}
      <div>
        <button
          type="button"
          className="chip mono"
          title={t('compactTip')}
          onClick={() => {
            void api.send(sessionId, '/compact')
            onCompact?.()
          }}
        >
          /compact
        </button>
      </div>
      {breakdown?.estimated && <p className="context-note">{t('contextNote')}</p>}
    </>
  )
}

export function ContextCard({
  usage,
  items = [],
  sessionId,
  api,
  open: controlledOpen,
  onToggle
}: {
  usage: { used: number; size: number } | null
  items?: TranscriptItem[]
  sessionId: string
  api: AgyApi
  open?: boolean
  onToggle?: () => void
}): React.JSX.Element {
  const { t } = useI18n()
  const [localOpen, setLocalOpen] = useState(false)
  const open = controlledOpen ?? localOpen
  const toggle = onToggle ?? (() => setLocalOpen((prev) => !prev))
  const pct = contextPercent(usage)
  return (
    <section className="rail-card context-card" aria-label={t('context')}>
      <button type="button" className="rail-card-head" aria-expanded={open} onClick={toggle}>
        <h4>{pct === null ? t('context') : t('contextPct', { pct })}</h4>
        <Icon name="chevronRight" size={14} className="disc-chev" />
      </button>
      <CollapsiblePanel open={open}>
        <div className="rail-card-body">
          <ContextDetails usage={usage} items={items} sessionId={sessionId} api={api} />
        </div>
      </CollapsiblePanel>
    </section>
  )
}
