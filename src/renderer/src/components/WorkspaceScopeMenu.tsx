import { useEffect, useRef, useState } from 'react'
import { folderName } from '../../../shared/paths'
import { useI18n } from '../i18n'
import { Icon } from './Icon'
import './workspace-scope.css'

export function WorkspaceScopeMenu({
  primary,
  extraDirs,
  disabled = false,
  onPickPrimary,
  onAdd,
  onRemove
}: {
  primary: string
  extraDirs: readonly string[]
  disabled?: boolean
  onPickPrimary?: () => void
  onAdd: () => void | Promise<void>
  onRemove: (dir: string) => void | Promise<void>
}): React.JSX.Element {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        setOpen(false)
        triggerRef.current?.focus()
      }
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  const primaryName = folderName(primary)
  const label =
    extraDirs.length > 0
      ? t('workspaceScopeCount', { name: primaryName, count: extraDirs.length })
      : primaryName

  return (
    <div className="scope-menu-wrap" ref={wrapRef}>
      <button
        ref={triggerRef}
        type="button"
        className="pill"
        data-control="folder"
        aria-label={t('folderLabel', { name: primaryName })}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={extraDirs.length > 0 ? [primary, ...extraDirs].join('\n') : primary}
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="folder" size={14} />
        <span className="label">{label}</span>
        <Icon name="chevronDown" size={12} />
      </button>
      {open && (
        <div className="scope-popover" role="dialog" aria-label={t('workspaceScopeLabel')}>
          <div className="scope-popover-title">{t('workspaceScopeLabel')}</div>
          <div className="scope-item" title={primary}>
            <Icon name="folder" size={13} />
            <span className="scope-item-name">{primaryName}</span>
            <span className="scope-primary-tag">{t('primaryDir')}</span>
          </div>
          {extraDirs.map((dir) => {
            const name = folderName(dir)
            return (
              <div key={dir} className="scope-item" title={dir}>
                <Icon name="folder" size={13} />
                <span className="scope-item-name">{name}</span>
                <button
                  type="button"
                  className="scope-rm"
                  aria-label={t('removeAdditionalDir', { name })}
                  onClick={() => void onRemove(dir)}
                >
                  <Icon name="x" size={12} />
                </button>
              </div>
            )
          })}
          <div className="scope-sep" />
          <button
            type="button"
            className="scope-action"
            onClick={() => {
              void onAdd()
            }}
          >
            <Icon name="plus" size={13} />
            <span>{t('addAdditionalDir')}</span>
          </button>
          {onPickPrimary && (
            <button
              type="button"
              className="scope-action"
              onClick={() => {
                setOpen(false)
                onPickPrimary()
              }}
            >
              <Icon name="folder" size={13} />
              <span>{t('changePrimaryDir')}</span>
            </button>
          )}
        </div>
      )}
    </div>
  )
}
