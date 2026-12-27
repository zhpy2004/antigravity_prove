import { memo, useContext } from 'react'
import { ForkContext } from './fork-context'
import { ScheduleMessage } from './ScheduleActions'
import { useI18n } from '../i18n'
import { copyText, runPluginItem } from '../menu-actions'
import { SlotBoundary, usePlugins, useToast } from '../plugins/PluginProvider'
import { Icon } from './Icon'

/** Copy for one of the user's own messages: shown below the bubble when its row is hovered. */
export const UserMessageActions = memo(function UserMessageActions({
  itemId,
  text
}: {
  itemId?: string
  text: string
}): React.JSX.Element | null {
  const { t } = useI18n()
  const toast = useToast()
  const fork = useContext(ForkContext)
  const turn = itemId ? fork?.userTurns.get(itemId) : undefined
  if (!text.trim()) return null
  return (
    <div className="msg-actions user-actions" role="group" aria-label={t('userMessageActions')}>
      <button
        type="button"
        className="msg-action"
        onClick={() =>
          void copyText(text).then((ok) => toast({ text: ok ? t('copied') : t('copyTextFailed') }))
        }
      >
        <Icon name="copy" size={14} />
        <span>{t('copy')}</span>
      </button>
      {fork && turn !== undefined && (
        <button
          type="button"
          className="msg-action"
          data-fork-resend={turn}
          onClick={() => fork.startEditForkResend(turn, text)}
        >
          <Icon name="reply" size={14} />
          <span>{t('editForkResend')}</span>
        </button>
      )}
      <ScheduleMessage text={text} />
    </div>
  )
})

/**
 * Completed replies keep Copy and plugin actions below the answer and its changes.
 * Other messages show them on hover or keyboard focus.
 */
export const MessageActions = memo(function MessageActions({
  sessionId,
  children,
  text
}: {
  sessionId: string
  children?: React.ReactNode
  /** The reply's raw Markdown source. */
  text: string
}): React.JSX.Element | null {
  const { t, lang } = useI18n()
  const { enabled } = usePlugins()
  const toast = useToast()
  if (!text.trim()) return null
  return (
    <div className="msg-actions" role="group" aria-label={t('messageActions')}>
      <button
        type="button"
        className="msg-action"
        onClick={() =>
          void copyText(text).then((ok) => toast({ text: ok ? t('copied') : t('copyTextFailed') }))
        }
      >
        <Icon name="copy" size={14} />
        <span>{t('copy')}</span>
      </button>
      {enabled.flatMap((p) =>
        (p.slots.messageActions ?? []).map((a) => (
          <button
            type="button"
            className="msg-action"
            key={`${p.manifest.id}:${a.id}`}
            onClick={() => runPluginItem(p.manifest.id, () => a.run({ sessionId, text }))}
          >
            {a.icon && (
              <SlotBoundary pluginId={p.manifest.id}>
                <span className="msg-action-icon" aria-hidden="true">
                  {a.icon}
                </span>
              </SlotBoundary>
            )}
            <span>{a.label[lang]}</span>
          </button>
        ))
      )}
      {children}
    </div>
  )
})
