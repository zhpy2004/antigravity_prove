import { useState } from 'react'

/** A user message that is one of our own git action prompts: a short chip, full text on demand. */
export function ActionChip({ label, text }: { label: string; text: string }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <div className="action-chip">
      <button
        type="button"
        className="action-chip-btn"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {label}
      </button>
      {open && <pre className="action-chip-text">{text}</pre>}
    </div>
  )
}
