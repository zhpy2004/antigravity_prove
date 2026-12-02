import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { AgyApi } from '../../../../shared/ipc-contract'
import { absolute } from '../../mention'
import { useI18n, type MessageKey } from '../../i18n'
import { Icon } from '../Icon'

const MENU_HEIGHT = 190

/** The more menu of one file: copy its path, show it in the file manager, open it, attach it to the chat. */
export function DiffFileMenu({
  api,
  sessionId,
  root,
  path,
  deleted,
  onFail
}: {
  api: AgyApi
  sessionId: string
  /** The repository root; the diff's paths are relative to it. */
  root: string | undefined
  path: string
  /** The file no longer exists, so there is nothing to show, open or attach. */
  deleted: boolean
  /** An action failed: the pane shows this message. */
  onFail(message: MessageKey): void
}): React.JSX.Element {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  // The menu is drawn in the page body at the button's position, so neither the next file's
  // sticky bar nor the scrolling file list can cover or clip it.
  const [pos, setPos] = useState<React.CSSProperties>({})
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const list = useId()

  const toggle = (): void => {
    if (!open) {
      const r = button.current?.getBoundingClientRect()
      if (r) {
        const right = Math.max(0, window.innerWidth - r.right)
        setPos(
          r.bottom + 4 + MENU_HEIGHT > window.innerHeight
            ? { right, top: 'auto', bottom: Math.max(0, window.innerHeight - r.top + 4) }
            : { right, top: r.bottom + 4, bottom: 'auto' }
        )
      }
    }
    setOpen(!open)
  }

  useEffect(() => {
    if (!open) return
    menu.current?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus()
    const onDown = (e: MouseEvent): void => {
      const n = e.target as Node
      if (!menu.current?.contains(n) && !button.current?.contains(n)) setOpen(false)
    }
    // A fixed menu would drift away from its button: close it when anything moves.
    const close = (): void => setOpen(false)
    document.addEventListener('mousedown', onDown)
    window.addEventListener('resize', close)
    window.addEventListener('scroll', close, true)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', close, true)
    }
  }, [open])

  const abs = root && !deleted ? absolute(root, path) : undefined
  const items: { key: string; label: string; disabled?: boolean; run(): void }[] = [
    {
      key: 'copy',
      label: t('copyPath'),
      run: () => {
        const p = navigator.clipboard?.writeText(path)
        if (!p) onFail('copyFailed')
        else p.catch(() => onFail('copyFailed'))
      }
    },
    {
      key: 'reveal',
      label: t('revealInFolder'),
      disabled: !abs,
      run: () => {
        if (abs) api.revealPath(abs).catch(() => onFail('openFailed'))
      }
    },
    {
      key: 'open',
      label: t('openDefault'),
      disabled: !abs,
      run: () => {
        if (abs) api.openPath(abs).catch(() => onFail('openFailed'))
      }
    },
    {
      key: 'attach',
      label: t('attachToChat'),
      disabled: !abs,
      run: () => {
        if (abs)
          window.dispatchEvent(
            new CustomEvent('agy:attach-path', { detail: { sessionId, path: abs } })
          )
      }
    }
  ]

  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      setOpen(false)
      button.current?.focus()
    } else if (e.key === 'Tab') {
      // Tab leaves the menu: it closes and focus goes back to its button.
      e.preventDefault()
      setOpen(false)
      button.current?.focus()
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const opts = [
        ...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? [])
      ]
      if (!opts.length) return
      e.preventDefault()
      const i = opts.indexOf(document.activeElement as HTMLElement)
      const n = opts.length
      opts[e.key === 'ArrowDown' ? (i + 1) % n : (i - 1 + n) % n].focus()
    }
  }

  return (
    <span className="diff-file-menu" onKeyDown={onKeyDown}>
      <button
        ref={button}
        type="button"
        className="diff-link diff-more"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? list : undefined}
        aria-label={t('fileMenu')}
        title={t('fileMenu')}
        onClick={toggle}
      >
        <Icon name="more" size={14} />
      </button>
      {open &&
        createPortal(
          <div
            ref={menu}
            className="menu diff-menu diff-file-menu-list"
            role="menu"
            id={list}
            style={pos}
          >
            {items.map((i) => (
              <button
                key={i.key}
                type="button"
                role="menuitem"
                tabIndex={-1}
                disabled={i.disabled}
                className="menu-item"
                onClick={() => {
                  i.run()
                  setOpen(false)
                  button.current?.focus()
                }}
              >
                <span />
                <span>{i.label}</span>
              </button>
            ))}
          </div>,
          document.body
        )}
    </span>
  )
}
