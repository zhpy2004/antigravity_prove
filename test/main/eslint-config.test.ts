import { resolve } from 'node:path'
import { ESLint } from 'eslint'
import { describe, expect, it } from 'vitest'

const eslint = new ESLint({
  overrideConfigFile: resolve('eslint.config.mjs'),
  cache: false
})

const fixturePath = resolve('src/shared/_eslint-fixture.ts')

async function importsFirstMessages(code: string) {
  const [result] = await eslint.lintText(code, { filePath: fixturePath })
  return result.messages.filter((m) => m.ruleId === 'local/imports-first')
}

describe('local/imports-first ESLint rule', () => {
  it('allows directive prologues followed by import and import type declarations', async () => {
    const code = [
      "'use strict'",
      "import { join } from 'node:path'",
      "import type { ParsedPath } from 'node:path'",
      'export const sample = (p: ParsedPath): string => join(p.dir, p.base)'
    ].join('\n')

    expect(await importsFirstMessages(code)).toEqual([])
  })

  it('flags a mid-file import declaration as an error', async () => {
    const code = [
      'const value = 1',
      "import { join } from 'node:path'",
      "export const out = join('a', String(value))"
    ].join('\n')

    const messages = await importsFirstMessages(code)
    expect(messages).toHaveLength(1)
    expect(messages[0]).toMatchObject({
      ruleId: 'local/imports-first',
      severity: 2
    })
  })

  it('flags a mid-file import type declaration as an error', async () => {
    const code = [
      'const value = 1',
      "import type { ParsedPath } from 'node:path'",
      'export const fn = (p: ParsedPath): number => value + p.base.length'
    ].join('\n')

    const messages = await importsFirstMessages(code)
    expect(messages).toHaveLength(1)
    expect(messages[0]).toMatchObject({
      ruleId: 'local/imports-first',
      severity: 2
    })
  })
})
