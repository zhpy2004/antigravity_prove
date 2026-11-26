import { useEffect, useRef, useState } from 'react'
import type { AgyApi } from '../../../shared/ipc-contract'
import type { ConfigOption, QueuedPrompt, SessionView } from '../../../shared/types'
import { QueueList } from './QueueList'

const baseName = (p?: string): string =>
  p
    ? (p
        .replace(/[\\/]+$/, '')
        .split(/[\\/]/)
        .pop() ?? p)
    : ''

function ConfigSelect({
  option,
  label,
  control,
  selectRef,
  onChange
}: {
  option: ConfigOption | undefined
  label: string
  control: string
  selectRef: React.RefObject<HTMLSelectElement | null>
  onChange: (value: string) => void
}): React.JSX.Element {
  return (
    <span data-control={control}>
      <select
        ref={selectRef}
        aria-label={label}
        value={option?.currentValue ?? ''}
        disabled={!option}
        onChange={(e) => onChange(e.target.value)}
      >
        {(option?.options ?? []).map((o) => (
          <option key={o.value} value={o.value} title={o.description}>
            {o.name}
          </option>
        ))}
      </select>
    </span>
  )
}

export function Composer({
  view,
  sessionId,
  api,
  queue
}: {
  view: SessionView
  sessionId: string
  api: AgyApi
  queue: QueuedPrompt[]
}): React.JSX.Element {
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const modeRef = useRef<HTMLSelectElement>(null)
  const modelRef = useRef<HTMLSelectElement>(null)
  const thoughtRef = useRef<HTMLSelectElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  const opt = (id: string): ConfigOption | undefined => view.configOptions.find((o) => o.id === id)
  const setConfig =
    (id: string) =>
    (value: string): void =>
      void api.setConfig(sessionId, id, value)

  // Ctrl+Shift+M / I / E jump to the mode, model and thinking dropdowns.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!e.ctrlKey || !e.shiftKey || e.altKey || e.metaKey) return
      const target = { m: modeRef, i: modelRef, e: thoughtRef }[e.key.toLowerCase()]
      if (!target?.current) return
      e.preventDefault()
      target.current.focus()
      try {
        target.current.showPicker?.()
      } catch {
        /* not allowed without user activation in some environments */
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Esc interrupts from anywhere in the window (e.g. focus is on an ask card's radio button).
  const running = view.running
  useEffect(() => {
    if (!running) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      e.preventDefault()
      void api.cancel(sessionId)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [running, api, sessionId])

  const submit = (): void => {
    const sent = text
    if (!sent.trim()) return
    setText('')
    setError(null)
    api.send(sessionId, sent).catch((e: unknown) => {
      // Never lose what the user typed: put it back unless they've started typing again.
      setText((cur) => (cur === '' ? sent : cur))
      setError(e instanceof Error ? e.message : String(e))
    })
  }

  return (
    <div className="composer">
      <QueueList
        sessionId={sessionId}
        items={queue}
        api={api}
        onEdit={(t) => {
          setText(t)
          inputRef.current?.focus()
        }}
      />
      <textarea
        ref={inputRef}
        aria-label="Message"
        placeholder={view.running ? 'Queue a message… (Esc to interrupt)' : 'Message Antigravity…'}
        value={text}
        rows={3}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            submit()
          }
        }}
      />
      {error && (
        <div className="composer-error" role="alert">
          {error}
        </div>
      )}
      <div className="composer-controls" data-testid="composer-controls">
        <span data-control="folder" className="folder" title={view.cwd}>
          {baseName(view.cwd)}
        </span>
        <ConfigSelect
          option={opt('mode')}
          label="Permission mode"
          control="mode"
          selectRef={modeRef}
          onChange={setConfig('mode')}
        />
        <ConfigSelect
          option={opt('model')}
          label="Model"
          control="model"
          selectRef={modelRef}
          onChange={setConfig('model')}
        />
        <ConfigSelect
          option={opt('thought_level')}
          label="Thinking level"
          control="thought_level"
          selectRef={thoughtRef}
          onChange={setConfig('thought_level')}
        />
        <span data-control="tier" className="tier-badge">
          {view.tierName ?? ''}
        </span>
      </div>
    </div>
  )
}
