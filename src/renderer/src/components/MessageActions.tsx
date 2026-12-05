import { useI18n } from '../i18n'
import { copyText, runPluginItem } from '../menu-actions'
import { SlotBoundary, usePlugins, useToast } from '../plugins/PluginProvider'
import { Icon } from './Icon'

/** Copy for one of the user's own messages: shown below the bubble when its row is hovered. */
export function UserMessageActions({ text }: { text: string }): React.JSX.Element | null {
  const { t } = useI18n()
  const toast = useToast()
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
    </div>
  )
}

/**
 * The small bar at the top-right of an agent reply: the built-in Copy, then each enabled
 * plugin's message actions. CSS shows it on hover and while any button in it has focus, so it
 * stays reachable with the keyboard.
 */
export function MessageActions({
  sessionId,
  text
}: {
  sessionId: string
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
    </div>
  )
}
