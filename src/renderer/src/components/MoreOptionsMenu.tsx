import { extraConfigOptions } from '../../../shared/config-order'
import type { ConfigOption } from '../../../shared/types'
import { useI18n } from '../i18n'
import { PillMenu } from './PillMenu'

/** Generic PillMenu grouping every unknown selectable configOption beyond model/thought_level/mode. */
export function MoreOptionsMenu({
  options,
  valueOf,
  open,
  onOpenChange,
  onPick,
  onAfterPick
}: {
  options: ConfigOption[]
  valueOf: (o: ConfigOption) => string
  open: boolean
  onOpenChange: (open: boolean) => void
  onPick: (configId: string, value: string) => void
  onAfterPick?: () => void
}): React.JSX.Element | null {
  const { t, optionName } = useI18n()
  const extras = extraConfigOptions(options)
  if (extras.length === 0) return null
  return (
    <PillMenu
      control="more"
      label={t('moreOptions')}
      icon="sliders"
      open={open}
      onOpenChange={onOpenChange}
      onAfterPick={onAfterPick}
      groups={extras.map((o) => ({
        id: o.id,
        label: o.name || o.id,
        badge: t('rawOption'),
        options: o.options.map((x) => ({
          value: x.value,
          name: optionName(o.id, x.value, x.name),
          ...(x.description ? { description: x.description } : {})
        })),
        current: valueOf(o),
        onPick: (value) => onPick(o.id, value)
      }))}
    >
      <span className="label">{t('moreOptions')}</span>
    </PillMenu>
  )
}
