import type { PrInfo } from '../../shared/git-types'
import type { MessageKey, Translate } from './i18n'

const STATE_KEY: Record<NonNullable<PrInfo['state']>, MessageKey> = {
  OPEN: 'prStateOpen',
  DRAFT: 'prStateDraft',
  MERGED: 'prStateMerged',
  CLOSED: 'prStateClosed'
}

/** "PR #12 · Open" (just "PR #12" while the state is not known). */
export function prLabel(pr: PrInfo, t: Translate): string {
  return pr.state
    ? t('prLine', { n: pr.number, state: t(STATE_KEY[pr.state]) })
    : t('prLineBare', { n: pr.number })
}
