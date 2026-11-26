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

  const submit = (): void => {
    const t = text.trim()
    if (!t) return
    void api.send(sessionId, text)
    setText('')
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
          } else if (e.key === 'Escape' && view.running) {
            e.preventDefault()
            void api.cancel(sessionId)
          }
        }}
      />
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
