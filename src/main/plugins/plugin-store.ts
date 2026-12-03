import * as fs from 'node:fs'
import { join } from 'node:path'

const NAME = /^[a-z0-9-]{1,40}$/

function checkName(name: string): void {
  if (!NAME.test(name)) throw new Error(`invalid plugin store name: ${name}`)
}

/**
 * A plugin's private JSON storage: one `<name>.json` file per name inside `dir`
 * (userData/plugins/<id>). Written as tmp + rename, like session-config.ts.
 */
export class PluginStore {
  constructor(private dir: string) {}

  /** The stored value, or `fallback` when the file is missing or corrupt. */
  read<T>(name: string, fallback: T): T {
    checkName(name)
    try {
      return JSON.parse(fs.readFileSync(join(this.dir, `${name}.json`), 'utf8')) as T
    } catch {
      return fallback
    }
  }

  write(name: string, value: unknown): void {
    checkName(name)
    fs.mkdirSync(this.dir, { recursive: true })
    const file = join(this.dir, `${name}.json`)
    const tmp = `${file}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(value), 'utf8')
    fs.renameSync(tmp, file)
  }
}
