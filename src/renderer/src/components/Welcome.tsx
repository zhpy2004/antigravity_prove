import { useRef, useState } from 'react'
import type { AgyApi } from '../../../shared/ipc-contract'
import { folderName } from '../../../shared/paths'
import type { ConfigOption, SessionInit } from '../../../shared/types'
import { Icon } from './Icon'
import { PillMenu } from './PillMenu'

const LAST_FOLDER = 'welcome.lastFolder'
const LAST_CONFIG = 'welcome.config'
const CONFIG_IDS = ['mode', 'model', 'thought_level'] as const

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
function writeStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* ignore */
  }
}
function readChoice(): Record<string, string> {
  try {
    const v = JSON.parse(readStorage(LAST_CONFIG) ?? '{}')
    return v && typeof v === 'object' ? v : {}
  } catch {
    return {}
  }
}

/**
 * New-session screen: pick a folder, mode and model, type the first message. The session
 * is only created when that message is sent (agy does not list empty sessions), and the
 * chosen mode/model are applied to it before the message goes out. The option lists come
 * from the last session the app saw (`configOptions`); without them no pickers are shown.
 */
export function Welcome({
  api,
  onCreated,
  configOptions = []
}: {
  api: AgyApi
  onCreated: (init: SessionInit, cwd: string) => void
  configOptions?: ConfigOption[]
}): React.JSX.Element {
  const [folder, setFolder] = useState<string | null>(() => readStorage(LAST_FOLDER))
  const [choice, setChoice] = useState<Record<string, string>>(readChoice)
  const [menu, setMenu] = useState<null | 'mode' | 'model'>(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  const opt = (id: string): ConfigOption | undefined => configOptions.find((o) => o.id === id)
  const valueOf = (id: string): string | undefined => {
    const o = opt(id)
    const want = choice[id]
    return o && want && o.options.some((x) => x.value === want) ? want : o?.currentValue
  }
  const nameOf = (id: string): string | undefined => {
    const v = valueOf(id)
    return opt(id)?.options.find((x) => x.value === v)?.name ?? v
  }
  const pick =
    (id: string) =>
    (value: string): void => {
      const next = { ...choice, [id]: value }
      setChoice(next)
      writeStorage(LAST_CONFIG, JSON.stringify(next))
    }

  const choose = async (): Promise<string | null> => {
    const picked = await api.pickFolder()
    if (picked) {
      setFolder(picked)
      writeStorage(LAST_FOLDER, picked)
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
      const created = await api.newSession(cwd)
      // Apply the chosen mode / model / thinking level before the first message.
      let options = created.configOptions
      for (const id of CONFIG_IDS) {
        const want = choice[id]
        const o = options.find((x) => x.id === id)
        if (!want || !o || want === o.currentValue || !o.options.some((x) => x.value === want))
          continue
        await api.setConfig(created.sessionId, id, want)
        options = options.map((x) => (x.id === id ? { ...x, currentValue: want } : x))
      }
      onCreated({ ...created, configOptions: options }, cwd)
      setText('')
      await api.send(created.sessionId, message)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const mode = opt('mode')
  const model = opt('model')
  const thought = opt('thought_level')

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
            {mode && (
              <PillMenu
                control="mode"
                label="Permission mode"
                icon="shield"
                open={menu === 'mode'}
                onOpenChange={(o) => setMenu(o ? 'mode' : null)}
                groups={[
                  {
                    id: 'mode',
                    options: mode.options,
                    current: valueOf('mode'),
                    onPick: pick('mode')
                  }
                ]}
              >
                <span className="label">{nameOf('mode')}</span>
              </PillMenu>
            )}
            {model && (
              <PillMenu
                control="model"
                label="Model"
                icon="sparkle"
                open={menu === 'model'}
                onOpenChange={(o) => setMenu(o ? 'model' : null)}
                groups={[
                  {
                    id: 'model',
                    label: 'Model',
                    options: model.options,
                    current: valueOf('model'),
                    onPick: pick('model')
                  },
                  ...(thought
                    ? [
                        {
                          id: 'thought',
                          label: 'Thinking',
                          options: thought.options,
                          current: valueOf('thought_level'),
                          onPick: pick('thought_level')
                        }
                      ]
                    : [])
                ]}
              >
                <span className="label">{nameOf('model')}</span>
                {thought && <span className="sub">{nameOf('thought_level')}</span>}
              </PillMenu>
            )}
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
