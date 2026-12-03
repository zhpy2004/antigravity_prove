/** Copies text to the clipboard; false when the clipboard is missing or refuses. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

/**
 * Runs a plugin's menu / toolbar item. Event-handler errors are not caught by a React error
 * boundary, so a throwing (or rejecting) item is logged here and never reaches the app.
 */
export function runPluginItem(pluginId: string, run: () => unknown): void {
  const fail = (e: unknown): void =>
    console.error(`[plugins] an item of plugin "${pluginId}" failed`, e)
  try {
    const out = run()
    if (out && typeof (out as PromiseLike<unknown>).then === 'function') {
      void Promise.resolve(out).catch(fail)
    }
  } catch (e) {
    fail(e)
  }
}
