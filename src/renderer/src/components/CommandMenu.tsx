import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useI18n } from '../i18n'

export interface Command {
  id: string
  group?: string
  label: string
  subtitle?: string
  shortcut?: string
  terms: string
  run(): void
}

function tokenScore(token: string, raw: string): number {
  const text = raw.toLowerCase()
  const idx = text.indexOf(token)
  if (idx === 0) return 100 + Math.min(20, token.length)
  if (idx > 0) {
    const prev = text[idx - 1]
    const boundary = prev === ' ' || prev === '·' || prev === '/' || prev === '-' || prev === ':'
    return (boundary ? 82 : 64) - Math.min(24, idx)
  }
  let pos = 0
  let first = -1
  let bonus = 0
  for (let i = 0; i < text.length && pos < token.length; i++) {
    if (text[i] === token[pos]) {
      if (first < 0) first = i
      if (i === 0 || text[i - 1] === ' ' || text[i - 1] === '-' || text[i - 1] === '/') bonus += 4
      pos++
    }
  }
  if (pos !== token.length) return 0
  return Math.max(12, 42 + bonus - Math.min(24, first) - Math.min(16, text.length - token.length))
}

function matchScore(query: string, cmd: Command): number {
  const tokens = query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  if (!tokens.length) return 1
  const label = cmd.label
  const fallback = [cmd.subtitle ?? '', cmd.group ?? '', cmd.terms].join(' ')
  let total = 0
  for (const token of tokens) {
    const labelScore = tokenScore(token, label)
    const extraScore = Math.floor(tokenScore(token, fallback) * 0.7)
    const best = Math.max(labelScore, extraScore)
    if (best <= 0) return 0
    total += best
  }
  return total
}

function groupCommands(
  list: Command[]
): { group: string; items: { cmd: Command; idx: number }[] }[] {
  const groups: { group: string; items: { cmd: Command; idx: number }[] }[] = []
  const byName = new Map<string, { group: string; items: { cmd: Command; idx: number }[] }>()
  list.forEach((cmd, idx) => {
    const name = cmd.group ?? ''
    let bucket = byName.get(name)
    if (!bucket) {
      bucket = { group: name, items: [] }
      byName.set(name, bucket)
      groups.push(bucket)
    }
    bucket.items.push({ cmd, idx })
  })
  return groups
}

export function CommandMenu({ actions }: { actions: Command[] }): React.JSX.Element {
  const { t } = useI18n()
  const dialog = useRef<HTMLDialogElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  const [query, search] = useState('')
  const [index, select] = useState(0)
  const listId = useId()
  const title = t('paletteTitle')

  const matches = useMemo(() => {
    if (!query.trim()) return actions
    return actions
      .map((cmd, order) => ({ cmd, order, score: matchScore(query, cmd) }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score || a.order - b.order)
      .map((entry) => entry.cmd)
  }, [actions, query])

  const grouped = useMemo(() => groupCommands(matches), [matches])
  const current = matches.length ? Math.min(index, matches.length - 1) : 0

  const close = useCallback((): void => {
    const el = dialog.current
    if (!el) return
    if (el.close && el.open) el.close()
    el.removeAttribute('open')
    const prev = opener.current
    opener.current = null
    prev?.focus({ preventScroll: true })
  }, [])

  const open = useCallback((): void => {
    const el = dialog.current
    if (!el) return
    if (el.open) {
      close()
      return
    }
    const activeModal = document.querySelector(':modal')
    if (activeModal && activeModal !== el) return
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    search('')
    select(0)
    if (el.showModal) el.showModal()
    else el.setAttribute('open', '')
    field.current?.focus()
  }, [close])

  useEffect(() => {
    const shortcut = (event: KeyboardEvent): void => {
      if (
        !(event.ctrlKey || event.metaKey) ||
        event.shiftKey ||
        event.altKey ||
        event.code !== 'KeyK' ||
        event.isComposing ||
        event.repeat
      )
        return
      const el = dialog.current
      if (!el?.open) {
        const activeModal = document.querySelector(':modal')
        if (activeModal && activeModal !== el) return
      }
      event.preventDefault()
      open()
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [open])

  function choose(command: Command): void {
    close()
    command.run()
  }

  return (
    <>
      <button
        className="btn ux-commands"
        type="button"
        title={`${title} (Ctrl+K)`}
        aria-haspopup="dialog"
        onClick={open}
      >
        <span>{t('paletteButton')}</span>
        <kbd className="ux-commands-kbd" aria-hidden="true">
          Ctrl+K
        </kbd>
      </button>
      <dialog
        className="ux-palette"
        ref={dialog}
        aria-label={title}
        onClick={(e) => {
          if (e.target === e.currentTarget) close()
        }}
        onCancel={(e) => {
          e.preventDefault()
          close()
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            close()
          }
        }}
      >
        <header>
          <strong>{title}</strong>
          <button className="btn" type="button" onClick={close}>
            {t('close')}
          </button>
        </header>
        <input
          ref={field}
          role="combobox"
          aria-label={t('paletteSearchLabel')}
          placeholder={t('paletteSearch')}
          aria-expanded="true"
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={matches[current] ? listId + matches[current].id : undefined}
          value={query}
          onChange={(e) => {
            search(e.target.value)
            select(0)
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || !matches.length) return
            if (e.key === 'Enter') {
              e.preventDefault()
              choose(matches[current])
              return
            }
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
            e.preventDefault()
            const next =
              (current + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length
            select(next)
            document
              .getElementById(listId + matches[next].id)
              ?.scrollIntoView?.({ block: 'nearest' })
          }}
        />
        <div role="listbox" id={listId} aria-label={title}>
          {grouped.map(({ group, items }) => {
            const options = items.map(({ cmd, idx }) => (
              <div
                key={cmd.id}
                role="option"
                className="palette-option"
                id={listId + cmd.id}
                aria-selected={idx === current}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(cmd)}
              >
                <span className="palette-option-main">
                  <span className="palette-label">{cmd.label}</span>
                  {cmd.subtitle && <span className="palette-sub">{cmd.subtitle}</span>}
                </span>
                {cmd.shortcut && <kbd className="palette-kbd">{cmd.shortcut}</kbd>}
              </div>
            ))
            if (!group) return options
            return (
              <div key={group} role="group" aria-label={group} className="palette-group">
                <div className="palette-group-label" aria-hidden="true">
                  {group}
                </div>
                {options}
              </div>
            )
          })}
        </div>
        {!matches.length && <p role="status">{t('paletteEmpty')}</p>}
      </dialog>
    </>
  )
}
