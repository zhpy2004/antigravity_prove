import { extraConfigOptions } from '../../../shared/config-order'
import type { ConfigOption } from '../../../shared/types'
import { useI18n } from '../i18n'
import { PillMenu } from './PillMenu'

/** Generic PillMenu grouping every unknown selectable configOption beyond model/thought_level/mode. */
export function MoreOptionsMenu({
  options,
  valueOf,
  defaultOf,
  open,
  onOpenChange,
  onPick
}: {
  options: ConfigOption[]
  valueOf: (o: ConfigOption) => string
  /** Optional baseline default per option, used to compute the non-default count badge. */
  defaultOf?: (o: ConfigOption) => string | undefined
  open: boolean
  onOpenChange: (open: boolean) => void
  onPick: (configId: string, value: string) => void
}): React.JSX.Element | null {
  const { t, optionName } = useI18n()
  const extras = extraConfigOptions(options)
  if (extras.length === 0) return null
  const nonDefaultCount = defaultOf
    ? extras.filter((o) => {
        const dflt = defaultOf(o)
        return dflt !== undefined && valueOf(o) !== dflt
      }).length
    : 0
  return (
    <PillMenu
      control="more"
      label={t('moreOptions')}
      icon="sliders"
      tone={nonDefaultCount > 0 ? 'has-extra' : undefined}
      open={open}
      onOpenChange={onOpenChange}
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
      {nonDefaultCount > 0 && <span className="extra-count">{nonDefaultCount}</span>}
    </PillMenu>
  )
}
