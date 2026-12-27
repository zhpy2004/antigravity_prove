import { Fragment, useEffect, useRef } from 'react'
import { Icon, type IconName } from './Icon'

const ITEMS = '[role="menuitemradio"], [role="menuitemcheckbox"]'

export interface MenuGroup {
  id: string
  label?: string
  /** Subtle decorative tag next to the group label (e.g. raw passthrough); hidden from a11y name. */
  badge?: string
  /** `danger` options sit below a separator and are drawn in the warning colour. */
  options: {
    value: string
    name: string
    description?: string
    danger?: boolean
    /** On/off state of an option in a `toggles` group. */
    checked?: boolean
    disabled?: boolean
  }[]
  current?: string
  /** Independent on/off switches (checkboxes) instead of one radio choice. */
  toggles?: boolean
  onPick: (value: string) => void
}

/**
 * A pill button that opens a menu of radio choices above it (composer controls).
 * Open state is owned by the parent so keyboard shortcuts can open it. When it opens,
 * focus goes to the checked item of `focusGroup` (or of the first group).
 */
export function PillMenu({
  label,
  icon,
  children,
  groups,
  open,
  onOpenChange,
  focusGroup,
  control,
  tone,
  flash,
  onAfterPick
}: {
  label: string
  icon?: IconName
  children: React.ReactNode
  groups: MenuGroup[]
  open: boolean
  onOpenChange: (open: boolean) => void
  focusGroup?: string
  control: string
  /** Styling hook for a non-default state (e.g. a permissive permission mode). */
  tone?: string
  /** Momentary highlight pulse for optimistic keyboard cycling. */
  flash?: boolean
  /** Optional focus target invoked after picking an item (defaults to the trigger button). */
  onAfterPick?: () => void
}): React.JSX.Element {
  const anchorRef = useRef<HTMLSpanElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  // Focus the checked item when opening (or when the target group changes while open).
  useEffect(() => {
    if (!open || !menuRef.current) return
    const group = focusGroup ?? groups[0]?.id
    const target =
      menuRef.current.querySelector<HTMLElement>(`[data-group="${group}"][aria-checked="true"]`) ??
      menuRef.current.querySelector<HTMLElement>(`[data-group="${group}"]`) ??
      menuRef.current.querySelector<HTMLElement>(ITEMS)
    target?.focus()
  }, [open, focusGroup, groups])

  // Click outside closes.
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      if (!anchorRef.current?.contains(e.target as Node)) onOpenChange(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open, onOpenChange])

  const onMenuKey = (e: React.KeyboardEvent): void => {
    const items = [...(menuRef.current?.querySelectorAll<HTMLElement>(ITEMS) ?? [])]
    const i = items.indexOf(document.activeElement as HTMLElement)
    if (e.key === 'Escape') {
      // Handled here so the composer's window-level Esc (interrupt) does not fire.
      e.preventDefault()
      e.stopPropagation()
      onOpenChange(false)
      buttonRef.current?.focus()
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const n = items.length
      if (!n) return
      const next = e.key === 'ArrowDown' ? (i + 1) % n : (i - 1 + n) % n
      items[next].focus()
    } else if (e.key === 'Home') {
      e.preventDefault()
      items[0]?.focus()
    } else if (e.key === 'End') {
      e.preventDefault()
      items[items.length - 1]?.focus()
    } else if (e.key === 'Tab') {
      onOpenChange(false)
    }
  }

  return (
    <span className="menu-anchor" ref={anchorRef} data-control={control}>
      <button
        ref={buttonRef}
        type="button"
        className={flash ? 'pill mode-flash' : 'pill'}
        data-tone={tone}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        title={label}
        onClick={() => onOpenChange(!open)}
      >
        {icon && <Icon name={icon} size={14} />}
        {children}
        <Icon name="chevronDown" size={12} />
      </button>
      {open && (
        <div className="menu">
          <div
            className="menu-scroll"
            role="menu"
            aria-label={label}
            ref={menuRef}
            onKeyDown={onMenuKey}
          >
            {groups.map((g, gi) => (
              <div key={g.id} role="group" aria-label={g.label ?? label}>
                {gi > 0 && <div className="menu-sep" role="separator" />}
                {g.label && (
                  <div className="menu-label">
                    <span>{g.label}</span>
                    {g.badge && (
                      <span className="menu-raw-pill" aria-hidden="true">
                        {g.badge}
                      </span>
                    )}
                  </div>
                )}
                {g.options.map((o) => {
                  const checked = g.toggles ? !!o.checked : o.value === g.current
                  return (
                    <Fragment key={o.value}>
                      {o.danger && <div className="menu-sep" role="separator" />}
                      <button
                        type="button"
                        className={o.danger ? 'menu-item danger' : 'menu-item'}
                        role={g.toggles ? 'menuitemcheckbox' : 'menuitemradio'}
                        aria-checked={checked}
                        aria-disabled={o.disabled || undefined}
                        data-group={g.id}
                        tabIndex={-1}
                        onClick={() => {
                          if (o.disabled) return
                          g.onPick(o.value)
                          onOpenChange(false)
                          if (onAfterPick) onAfterPick()
                          else buttonRef.current?.focus()
                        }}
                      >
                        {checked ? <Icon name="check" size={14} /> : <span />}
                        <span>{o.name}</span>
                        {o.description && <span className="desc">{o.description}</span>}
                      </button>
                    </Fragment>
                  )
                })}
              </div>
            ))}
          </div>
        </div>
      )}
    </span>
  )
}
