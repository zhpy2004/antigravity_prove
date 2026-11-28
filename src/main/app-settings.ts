import * as fs from 'node:fs'
import { dirname } from 'node:path'
import {
  DEFAULT_SETTINGS,
  mergeSettings,
  type SettingsPatch,
  normalizeSettings,
  type AppSettings
} from '../shared/app-settings'

/**
 * The app's preferences in userData/app-settings.json ({ version, settings }). A file that
 * can't be parsed is renamed to `app-settings.json.corrupt-<time>` and defaults are used:
 * saves happen without the user doing anything (e.g. the last-seen plan), so leaving it in
 * place would lose it.
 */
export class AppSettingsStore {
  private value: AppSettings = DEFAULT_SETTINGS

  constructor(private readonly file: string) {
    let text: string
    try {
      text = fs.readFileSync(file, 'utf8')
    } catch {
      return // missing: defaults
    }
    try {
      this.value = normalizeSettings(JSON.parse(text)?.settings)
    } catch {
      // Corrupt: keep it for the user (the next save would replace it) and use defaults.
      try {
        fs.renameSync(file, `${file}.corrupt-${Date.now()}`)
      } catch {
        /* locked: it stays, and the next save replaces it */
      }
    }
  }

  get(): AppSettings {
    return this.value
  }

  patch(p: SettingsPatch): AppSettings {
    const next = mergeSettings(this.value, p)
    fs.mkdirSync(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp`
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, settings: next }, null, 2), 'utf8')
    fs.renameSync(tmp, this.file)
    this.value = next
    return next
  }
}
