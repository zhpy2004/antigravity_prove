import type { ManagerEvent } from '../shared/types'

/** Minimal window surface used for Windows taskbar attention cues. */
export interface AttentionWindow {
  isFocused(): boolean
  isDestroyed(): boolean
  flashFrame(flag: boolean): void
  setProgressBar(
    progress: number,
    options?: { mode?: 'none' | 'normal' | 'indeterminate' | 'error' | 'paused' }
  ): void
}

/**
 * Tracks unresolved permissions and non-deferred asks across sessions and mirrors them to
 * Windows taskbar cues (`flashFrame` / paused `setProgressBar`) when the window is unfocused.
 */
export class TaskbarAttention {
  private readonly pending = new Map<string, Set<string>>()
  private flashing = false
  private progressActive = false
  private disposed = false

  constructor(private readonly getWindow: () => AttentionWindow | null) {}

  onEvent(e: ManagerEvent): void {
    if (this.disposed || e.type !== 'host') return
    const ev = e.event
    if (ev.kind === 'permission') {
      if (ev.autoApproved) return
      this.add(e.sessionId, `perm:${ev.requestKey}`, true)
    } else if (ev.kind === 'permission_resolved') {
      this.remove(e.sessionId, `perm:${ev.requestKey}`)
    } else if (ev.kind === 'ask') {
      this.add(e.sessionId, `ask:${ev.askId}`, true)
    } else if (ev.kind === 'ask_resolved' || ev.kind === 'ask_deferred') {
      this.remove(e.sessionId, `ask:${ev.askId}`)
    } else if (ev.kind === 'agent_exit') {
      this.forgetSession(e.sessionId)
    }
  }

  onFocus(): void {
    if (this.disposed) return
    this.clearCues()
  }

  onBlur(): void {
    if (this.disposed) return
    this.sync(false)
  }

  forgetSession(sessionId: string): void {
    if (this.disposed) return
    if (!this.pending.delete(sessionId)) return
    this.sync(false)
  }

  resetAgent(): void {
    this.pending.clear()
    this.clearCues()
  }

  /** Clear taskbar cues when the current window closes without disposing for future recreated windows. */
  clearWindowCues(): void {
    if (this.disposed) return
    this.clearCues()
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.pending.clear()
    this.clearCues()
  }

  private add(sessionId: string, key: string, flash: boolean): void {
    let items = this.pending.get(sessionId)
    if (!items) {
      items = new Set()
      this.pending.set(sessionId, items)
    }
    const added = !items.has(key)
    items.add(key)
    this.sync(flash && added)
  }

  private remove(sessionId: string, key: string): void {
    const items = this.pending.get(sessionId)
    if (!items || !items.delete(key)) return
    if (items.size === 0) this.pending.delete(sessionId)
    this.sync(false)
  }

  private sync(flashIfUnfocused: boolean): void {
    const win = this.liveWindow()
    if (!win) {
      this.flashing = false
      this.progressActive = false
      return
    }
    if (this.pending.size === 0 || win.isFocused()) {
      this.clearCues()
      return
    }
    if (flashIfUnfocused && !this.flashing) {
      win.flashFrame(true)
      this.flashing = true
    }
    if (!this.progressActive) {
      win.setProgressBar(1, { mode: 'paused' })
      this.progressActive = true
    }
  }

  private clearCues(): void {
    const win = this.liveWindow()
    if (win) {
      if (this.flashing) win.flashFrame(false)
      if (this.progressActive) win.setProgressBar(-1)
    }
    this.flashing = false
    this.progressActive = false
  }

  private liveWindow(): AttentionWindow | null {
    const win = this.getWindow()
    return win && !win.isDestroyed() ? win : null
  }
}
