import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

export interface JsonStoreIo {
  existsSync: (p: string) => boolean
  readFileSync: (p: string, enc: BufferEncoding) => string
  writeFileSync: (p: string, data: string, enc: BufferEncoding) => void
  renameSync: (from: string, to: string) => void
  mkdirSync: (p: string, o: { recursive: true }) => unknown
}

export interface JsonStoreContractFactory<TStore> {
  fileName: string
  create: (filePath: string, io?: Partial<JsonStoreIo>) => TStore
  load?: (store: TStore) => void
  writeSample: (store: TStore) => void
  readCount: (store: TStore) => number
  writePrototypeKey: (store: TStore, key: string) => void
}

/**
 * Shared contract checks for persistent JSON stores:
 * 1. Corrupt JSON is backed up (`.corrupt-*`) and the store recovers cleanly.
 * 2. Locked/unreadable files (`EBUSY`) are never overwritten.
 * 3. Prototype-chain keys (`__proto__`, `constructor`, `prototype`) never pollute `Object.prototype`.
 */
export function assertJsonStoreContract<TStore>(
  name: string,
  factory: JsonStoreContractFactory<TStore>
): void {
  describe(`${name} JSON store contract`, () => {
    it('backs up corrupt JSON and recovers cleanly', () => {
      const dir = mkdtempSync(join(tmpdir(), 'json-store-corrupt-'))
      const filePath = join(dir, factory.fileName)
      try {
        writeFileSync(filePath, '{corrupt json', 'utf8')
        const store = factory.create(filePath)
        expect(() => factory.load?.(store)).not.toThrow()
        expect(factory.readCount(store)).toBe(0)
        expect(readdirSync(dir).some((f) => f.startsWith(`${factory.fileName}.corrupt-`))).toBe(
          true
        )
      } finally {
        rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
      }
    })

    it('never overwrites an unreadable/locked file', () => {
      const dir = mkdtempSync(join(tmpdir(), 'json-store-locked-'))
      const filePath = join(dir, factory.fileName)
      const writeSpy = vi.fn()
      try {
        const store = factory.create(filePath, {
          existsSync: () => true,
          readFileSync: () => {
            const err = new Error('locked') as NodeJS.ErrnoException
            err.code = 'EBUSY'
            throw err
          },
          writeFileSync: writeSpy
        })
        factory.load?.(store)
        expect(() => factory.writeSample(store)).toThrow()
        expect(writeSpy).not.toHaveBeenCalled()
      } finally {
        rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
      }
    })

    it('does not pollute Object.prototype with dangerous keys', () => {
      const dir = mkdtempSync(join(tmpdir(), 'json-store-proto-'))
      const filePath = join(dir, factory.fileName)
      try {
        const store = factory.create(filePath)
        factory.load?.(store)
        for (const key of ['__proto__', 'constructor', 'prototype']) {
          factory.writePrototypeKey(store, key)
        }
        expect(({} as Record<string, unknown>).polluted).toBeUndefined()
        expect(Object.prototype).not.toHaveProperty('polluted')
      } finally {
        rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
      }
    })
  })
}
