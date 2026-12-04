import { readFileSync } from 'fs'
import { resolve } from 'path'
import { describe, expect, test } from 'vitest'

const css = readFileSync(resolve(process.cwd(), 'src/renderer/src/styles.css'), 'utf8')

/** Declarations of the first rule whose selector list is exactly `selector`. */
function ruleBody(selector: string): string | undefined {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return css.match(new RegExp(`(?:^|\\})\\s*${esc}\\s*\\{([^}]*)\\}`, 'm'))?.[1]
}

describe('context menu CSS', () => {
  // The menu element carries both `menu` and `context-menu`. A bare `.context-menu`
  // rule has the same specificity as `.menu`, which comes later in the file, so the
  // fixed positioning, z-index and min-width were silently lost.
  test('context-menu overrides use a selector that beats the later .menu rule', () => {
    expect(ruleBody('.context-menu')).toBeUndefined()
    const body = ruleBody('.menu.context-menu')
    expect(body).toBeDefined()
    expect(body).toMatch(/position:\s*fixed/)
    expect(body).toMatch(/bottom:\s*auto/)
    expect(body).toMatch(/z-index:\s*70/)
    expect(body).toMatch(/min-width:\s*160px/)
  })
})
