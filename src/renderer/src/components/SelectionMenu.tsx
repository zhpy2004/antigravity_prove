import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useI18n } from '../i18n'
import { copyText, runPluginItem } from '../menu-actions'
import { SlotBoundary, usePlugins, useToast } from '../plugins/PluginProvider'
import { Icon } from './Icon'

export interface ContextMenuItem {
  id: string
  label: string
  icon?: React.ReactNode
  run(): void
}

/** Keep this far from the window edge, and the size assumed before the menu has been measured. */
const EDGE = 8
const GUESS_WIDTH = 220
const GUESS_ITEM_HEIGHT = 32

/**
 * A menu opened at a point (a right-click). Drawn in the page body at a fixed position, kept
 * inside the viewport. Esc, Tab, a press outside, scrolling or resizing close it; Up / Down /
 * Home / End move between items; Enter runs the focused one. Focus goes into the menu when it
 * opens and back to where it was when it closes by keyboard or by running an item.
 */
export function ContextMenu({
  items,
  position,
  onClose,
  label
}: {
  items: ContextMenuItem[]
  position: { x: number; y: number }
  onClose(): void
  /** The menu's accessible name. */
  label?: string
}): React.JSX.Element {
  const menu = useRef<HTMLDivElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  const onCloseRef = useRef(onClose)
  useLayoutEffect(() => {
    onCloseRef.current = onClose
  })

  // Clamp to the viewport. The element is moved directly (no state), once its size is known;
  // without layout (tests) a plausible size is assumed.
  useLayoutEffect(() => {
    const el = menu.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const w = r.width || GUESS_WIDTH
    const h = r.height || items.length * GUESS_ITEM_HEIGHT + 10
    el.style.left = `${Math.max(EDGE, Math.min(position.x, window.innerWidth - w - EDGE))}px`
    el.style.top = `${Math.max(EDGE, Math.min(position.y, window.innerHeight - h - EDGE))}px`
  }, [position.x, position.y, items.length])

  useEffect(() => {
    const el = menu.current
    const active = document.activeElement
    opener.current = active instanceof HTMLElement && active !== document.body ? active : null
    const options = (): HTMLElement[] => [
      ...(el?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? [])
    ]
    options()[0]?.focus()

    const close = (restoreFocus: boolean): void => {
      const back = opener.current
      if (restoreFocus && back?.isConnected) back.focus()
      onCloseRef.current()
    }
    const onDown = (e: MouseEvent): void => {
      if (!el?.contains(e.target as Node)) close(false)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' || e.key === 'Tab') {
        e.preventDefault()
        e.stopPropagation()
        close(true)
        return
      }
      const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End']
      if (!keys.includes(e.key)) return
      const opts = options()
      if (!opts.length) return
      e.preventDefault()
      e.stopPropagation()
      const i = opts.indexOf(document.activeElement as HTMLElement)
      const n = opts.length
      const next =
        e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? n - 1
            : e.key === 'ArrowDown'
              ? (i + 1) % n
              : (i - 1 + n) % n
      opts[next].focus()
    }
    // A fixed menu would drift away from the text it was opened on.
    const onScroll = (e: Event): void => {
      if (!el?.contains(e.target as Node)) close(false)
    }
    const dismiss = (): void => close(false)
    document.addEventListener('mousedown', onDown, true)
    document.addEventListener('keydown', onKey, true)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', dismiss)
    window.addEventListener('blur', dismiss)
    return () => {
      document.removeEventListener('mousedown', onDown, true)
      document.removeEventListener('keydown', onKey, true)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', dismiss)
      window.removeEventListener('blur', dismiss)
    }
  }, [])

  const choose = (item: ContextMenuItem): void => {
    try {
      item.run()
    } catch (e) {
      console.error(`[menu] item "${item.id}" failed`, e)
    }
    const back = opener.current
    if (back?.isConnected) back.focus()
    onCloseRef.current()
  }

  return createPortal(
    <div
      ref={menu}
      className="menu context-menu"
      role="menu"
      aria-label={label}
      style={{ left: position.x, top: position.y }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="menuitem"
          tabIndex={-1}
          className="menu-item"
          onClick={() => choose(item)}
        >
          <span className="icon" aria-hidden="true">
            {item.icon}
          </span>
          <span>{item.label}</span>
        </button>
      ))}
    </div>,
    document.body
  )
}

/**
 * Right-click on selected text inside `container`: Copy, then the enabled plugins' selection
 * items. With nothing selected (or the selection outside the container) the browser's own menu
 * is left alone.
 */
export function SelectionMenu({
  container,
  sessionId
}: {
  container: React.RefObject<HTMLElement | null>
  sessionId: string
}): React.JSX.Element | null {
  const { t, lang } = useI18n()
  const { enabled } = usePlugins()
  const toast = useToast()
  const [open, setOpen] = useState<{
    x: number
    y: number
    text: string
    sessionId: string
  } | null>(null)

  useEffect(() => {
    const el = container.current
    if (!el) return
    const onContext = (e: MouseEvent): void => {
      const sel = window.getSelection()
      if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return
      const text = sel.toString()
      if (!text.trim()) return
      const range = sel.getRangeAt(0)
      if (!el.contains(range.commonAncestorContainer)) return
      e.preventDefault()
      let { clientX: x, clientY: y } = e
      // Opened from the keyboard (the Menu key): there is no pointer, so use the selection.
      if (x === 0 && y === 0 && typeof range.getBoundingClientRect === 'function') {
        const box = range.getBoundingClientRect()
        x = box.left
        y = box.bottom
      }
      setOpen({ x, y, text, sessionId })
    }
    el.addEventListener('contextmenu', onContext)
    return () => el.removeEventListener('contextmenu', onContext)
  }, [container, sessionId])

  if (!open || open.sessionId !== sessionId) return null
  const { text } = open
  const items: ContextMenuItem[] = [
    {
      id: 'copy',
      label: t('copy'),
      icon: <Icon name="copy" size={14} />,
      run: () =>
        void copyText(text).then((ok) => toast({ text: ok ? t('copied') : t('copyTextFailed') }))
    },
    ...enabled.flatMap((p) =>
      (p.slots.selectionMenuItems ?? []).map((it) => ({
        id: `${p.manifest.id}:${it.id}`,
        label: it.label[lang],
        icon: it.icon ? <SlotBoundary pluginId={p.manifest.id}>{it.icon}</SlotBoundary> : undefined,
        run: () => runPluginItem(p.manifest.id, () => it.run({ sessionId, text }))
      }))
    )
  ]
  return (
    <ContextMenu
      items={items}
      position={{ x: open.x, y: open.y }}
      label={t('selectionMenu')}
      onClose={() => setOpen(null)}
    />
  )
}
