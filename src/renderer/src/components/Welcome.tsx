import { useRef, useState } from 'react'
import type { AgyApi } from '../../../shared/ipc-contract'
import { folderName } from '../../../shared/paths'
import type { SessionInit } from '../../../shared/types'
import { Icon } from './Icon'

const LAST_FOLDER = 'welcome.lastFolder'
const readLast = (): string | null => {
  try {
    return localStorage.getItem(LAST_FOLDER)
  } catch {
    return null
  }
}
const writeLast = (p: string): void => {
  try {
    localStorage.setItem(LAST_FOLDER, p)
  } catch {
    /* ignore */
  }
}

/**
 * New-session screen: pick a folder, type the first message. The session is only
 * created when that message is sent (no empty sessions in agy's list).
 */
export function Welcome({
  api,
  onCreated
}: {
  api: AgyApi
  onCreated: (init: SessionInit, cwd: string) => void
}): React.JSX.Element {
  const [folder, setFolder] = useState<string | null>(readLast)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  const choose = async (): Promise<string | null> => {
    const picked = await api.pickFolder()
    if (picked) {
      setFolder(picked)
      writeLast(picked)
    }
    return picked
  }

  const start = async (): Promise<void> => {
    const message = text
    if (!message.trim() || busy) return
    setError(null)
    const cwd = folder ?? (await choose())
    if (!cwd) return // picker cancelled: keep the draft
    setBusy(true)
    try {
      const init = await api.newSession(cwd)
      onCreated(init, cwd)
      setText('')
      await api.send(init.sessionId, message)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="welcome">
      <div className="column">
        <h1 className="welcome-title">What should we work on?</h1>
        <div className="composer">
          <textarea
            ref={inputRef}
            autoFocus
            aria-label="Message"
            placeholder="Describe a task, ask a question…"
            value={text}
            rows={3}
            disabled={busy}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                void start()
              }
            }}
          />
          {error && (
            <div className="composer-error" role="alert">
              {error}
            </div>
          )}
          <div className="composer-bar">
            <button
              type="button"
              className="pill"
              aria-label={folder ? `Folder: ${folderName(folder)}` : 'Choose folder'}
              title={folder ?? 'Choose the project folder'}
              onClick={() => void choose()}
            >
              <Icon name="folder" size={14} />
              <span className="label">{folder ? folderName(folder) : 'Choose folder'}</span>
              <Icon name="chevronDown" size={12} />
            </button>
            <span className="spacer" />
            <button
              type="button"
              className="send-button"
              aria-label="Send"
              title="Send (Enter)"
              disabled={!text.trim() || busy}
              onClick={() => void start()}
            >
              <Icon name="arrowUp" size={16} />
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
