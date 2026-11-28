import { useEffect, useId, useRef, useState } from 'react'
import type { AgyApi } from '../../../../shared/ipc-contract'
import { absolute } from '../../mention'
import { useI18n } from '../../i18n'

/** "⋯" menu of one file: copy its path, show it in the file manager, open it, attach it to the chat. */
export function DiffFileMenu({
  api,
  sessionId,
  root,
  path
}: {
  api: AgyApi
  sessionId: string
  /** The repository root; the diff's paths are relative to it. */
  root: string | undefined
  path: string
}): React.JSX.Element {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLSpanElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const list = useId()

  useEffect(() => {
    if (!open) return
    anchor.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
    const onDown = (e: MouseEvent): void => {
      if (!anchor.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  const abs = root ? absolute(root, path) : undefined
  const items: { key: string; label: string; disabled?: boolean; run(): void }[] = [
    {
      key: 'copy',
      label: t('copyPath'),
      run: () => {
        navigator.clipboard?.writeText(path).catch(() => {})
      }
    },
    {
      key: 'reveal',
      label: t('revealInFolder'),
      disabled: !abs,
      run: () => {
        if (abs) api.revealPath(abs).catch(() => {})
      }
    },
    {
      key: 'open',
      label: t('openDefault'),
      disabled: !abs,
      run: () => {
        if (abs) api.openPath(abs).catch(() => {})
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
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const opts = [
        ...(anchor.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? [])
      ]
      if (!opts.length) return
      e.preventDefault()
      const i = opts.indexOf(document.activeElement as HTMLElement)
      const n = opts.length
      opts[e.key === 'ArrowDown' ? (i + 1) % n : (i - 1 + n) % n].focus()
    }
  }

  return (
    <span className="menu-anchor diff-file-menu" ref={anchor} onKeyDown={onKeyDown}>
      <button
        ref={button}
        type="button"
        className="diff-link diff-more"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? list : undefined}
        aria-label={t('fileMenu')}
        title={t('fileMenu')}
        onClick={() => setOpen(!open)}
      >
        ⋯
      </button>
      {open && (
        <div className="menu diff-menu diff-file-menu-list" role="menu" id={list}>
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
        </div>
      )}
    </span>
  )
}
