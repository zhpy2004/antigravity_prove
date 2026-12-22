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

describe('local/no-inline-import-type ESLint rule', () => {
  const mainFixture = resolve('src/main/_eslint-fixture.ts')

  async function inlineImportMessages(code: string) {
    const [result] = await eslint.lintText(code, { filePath: mainFixture })
    return result.messages.filter((m) => m.ruleId === 'local/no-inline-import-type')
  }

  it('allows top-level import type declarations', async () => {
    const code = [
      "import type { Stats } from 'node:fs'",
      'export const sizeOf = (s: Stats): number => s.size'
    ].join('\n')

    expect(await inlineImportMessages(code)).toEqual([])
  })

  it('flags an inline import() type as an error', async () => {
    const code =
      "export async function stat(): Promise<import('node:fs').Stats | null> { return null }"

    const messages = await inlineImportMessages(code)
    expect(messages).toHaveLength(1)
    expect(messages[0]).toMatchObject({
      ruleId: 'local/no-inline-import-type',
      severity: 2
    })
  })
})

describe('local/no-lazy-dotall-regex ESLint rule', () => {
  const mainFixture = resolve('src/main/_eslint-fixture.ts')
  const rendererFixture = resolve('src/renderer/_eslint-fixture.ts')

  async function dotallMessages(code: string, filePath: string) {
    const [result] = await eslint.lintText(code, { filePath })
    return result.messages.filter((m) => m.ruleId === 'local/no-lazy-dotall-regex')
  }

  it('allows line-bounded regexes in src/main', async () => {
    const code = 'export const re = /foo[^\\r\\n]*bar/\n'
    expect(await dotallMessages(code, mainFixture)).toEqual([])
  })

  it('flags unguarded lazy [\\s\\S]*? regexes in src/main', async () => {
    const code = 'export const re = /<tag>[\\s\\S]*?<\\/tag>/\n'
    const messages = await dotallMessages(code, mainFixture)
    expect(messages).toHaveLength(1)
    expect(messages[0]).toMatchObject({
      ruleId: 'local/no-lazy-dotall-regex',
      severity: 2
    })
  })

  it('does not apply to renderer files', async () => {
    const code = 'export const re = /<tag>[\\s\\S]*?<\\/tag>/\n'
    expect(await dotallMessages(code, rendererFixture)).toEqual([])
  })
})
