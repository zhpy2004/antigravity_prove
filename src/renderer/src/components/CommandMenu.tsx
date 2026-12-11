import { useEffect, useId, useRef, useState } from 'react'
import { useI18n } from '../i18n'

interface Command {
  id: string
  label: string
  terms: string
  run(): void
}

export function CommandMenu({ actions }: { actions: Command[] }): React.JSX.Element {
  const zh = useI18n().lang === 'zh'
  const dialog = useRef<HTMLDialogElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const [query, search] = useState('')
  const [index, select] = useState(0)
  const list = useId()
  const title = zh ? '命令面板' : 'Command palette'
  const terms = query.toLowerCase().trim().split(/\s+/)
  const matches = actions.filter((a) =>
    terms.every((word) => (a.label + ' ' + a.terms).toLowerCase().includes(word))
  )
  const current = Math.min(index, matches.length - 1)
  function open(): void {
    if (document.querySelector(':modal')) return
    search('')
    select(0)
    dialog.current?.showModal()
    field.current?.focus()
  }
  useEffect(() => {
    const shortcut = (event: KeyboardEvent): void => {
      if (
        !(event.ctrlKey || event.metaKey) ||
        event.shiftKey ||
        event.altKey ||
        event.code !== 'KeyK' ||
        event.isComposing ||
        event.repeat ||
        document.querySelector(':modal')
      )
        return
      event.preventDefault()
      open()
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [])
  function choose(command: Command): void {
    dialog.current?.close()
    command.run()
  }
  return (
    <>
      <button
        className="btn ux-commands"
        type="button"
        title={title + ' (Ctrl+K)'}
        aria-haspopup="dialog"
        onClick={open}
      >
        {zh ? '命令' : 'Commands'}
      </button>
      <dialog
        className="ux-palette"
        ref={dialog}
        aria-label={title}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            dialog.current?.close()
          }
        }}
      >
        <header>
          <strong>{title}</strong>
          <button className="btn" type="button" onClick={() => dialog.current?.close()}>
            {zh ? '关闭' : 'Close'}
          </button>
        </header>
        <input
          ref={field}
          role="combobox"
          aria-label={zh ? '搜索命令' : 'Search commands'}
          placeholder={zh ? '搜索命令…' : 'Search commands…'}
          aria-expanded="true"
          aria-controls={list}
          aria-autocomplete="list"
          aria-activedescendant={matches[current] ? list + matches[current].id : undefined}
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
            document.getElementById(list + matches[next].id)?.scrollIntoView({ block: 'nearest' })
          }}
        />
        <div role="listbox" id={list} aria-label={title}>
          {matches.map((a, i) => (
            <div
              key={a.id}
              role="option"
              id={list + a.id}
              aria-selected={i === current}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(a)}
            >
              {a.label}
            </div>
          ))}
        </div>
        {!matches.length && <p role="status">{zh ? '没有匹配的命令' : 'No matching commands'}</p>}
      </dialog>
    </>
  )
}
