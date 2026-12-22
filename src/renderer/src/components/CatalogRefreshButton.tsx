import type { CatalogRefreshState } from '../host-store'
import { useI18n } from '../i18n'
import { Icon } from './Icon'

/** Manual refresh button triggering an ACP Runtime Catalog probe (decoupled from quota). */
export function CatalogRefreshButton({
  state,
  onClick
}: {
  state: CatalogRefreshState
  onClick: () => void
}): React.JSX.Element {
  const { t } = useI18n()
  const busy = state === 'refreshing'
  const label = busy
    ? t('refreshingCatalog')
    : state === 'error'
      ? t('retryRefreshCatalog')
      : t('refreshCatalog')
  return (
    <button
      type="button"
      className="catalog-refresh"
      data-state={state}
      aria-busy={busy}
      disabled={busy}
      onClick={onClick}
    >
      <Icon name="refresh" size={13} className={busy ? 'spinning' : undefined} />
      <span>{label}</span>
    </button>
  )
}
