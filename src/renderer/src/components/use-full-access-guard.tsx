import { useCallback, useState } from 'react'
import { createPortal } from 'react-dom'
import { FULL_ACCESS } from '../../../shared/full-access'
import { FullAccessDialog } from './FullAccessDialog'

const ACK_KEY = 'agy.fullAccessAck'

function acknowledged(): boolean {
  try {
    return localStorage.getItem(ACK_KEY) === '1'
  } catch {
    return false
  }
}

/** Marks the full-access option so the menu draws it apart and in the warning colour. */
export function withDanger<T extends { value: string }>(
  options: T[]
): (T & { danger?: boolean })[] {
  return options.map((o) => (o.value === FULL_ACCESS ? { ...o, danger: true } : o))
}

/**
 * Wraps a "pick this option" callback: choosing full access first asks (unless the user ticked
 * "don't ask again"); every other value goes straight through.
 */
export function useFullAccessGuard(): {
  guard: (apply: (value: string) => void) => (value: string) => void
  dialog: React.ReactPortal | null
} {
  const [pending, setPending] = useState<(() => void) | null>(null)
  const guard = useCallback(
    (apply: (value: string) => void) =>
      (value: string): void => {
        if (value !== FULL_ACCESS || acknowledged()) return apply(value)
        setPending(() => () => apply(value))
      },
    []
  )
  // A portal: the composer's glass / containment would otherwise trap a fixed backdrop.
  const dialog = pending
    ? createPortal(
        <FullAccessDialog
          onCancel={() => setPending(null)}
          onConfirm={(dontAsk) => {
            if (dontAsk) {
              try {
                localStorage.setItem(ACK_KEY, '1')
              } catch {
                /* the dialog just comes back next time */
              }
            }
            pending()
            setPending(null)
          }}
        />,
        document.body
      )
    : null
  return { guard, dialog }
}
