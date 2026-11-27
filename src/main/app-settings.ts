import * as fs from 'node:fs'
import { dirname } from 'node:path'
import {
  DEFAULT_SETTINGS,
  mergeSettings,
  normalizeSettings,
  type AppSettings
} from '../shared/app-settings'

/**
 * The app's preferences in userData/app-settings.json ({ version, settings }). A file that
 * can't be read is left alone (defaults are used) until the user changes something.
 */
export class AppSettingsStore {
  private value: AppSettings = DEFAULT_SETTINGS

  constructor(private readonly file: string) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
      this.value = normalizeSettings(parsed?.settings)
    } catch {
      /* missing or corrupt: defaults */
    }
  }

  get(): AppSettings {
    return this.value
  }

  patch(p: Partial<AppSettings>): AppSettings {
    const next = mergeSettings(this.value, p)
    fs.mkdirSync(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp`
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, settings: next }, null, 2), 'utf8')
    fs.renameSync(tmp, this.file)
    this.value = next
    return next
  }
}
