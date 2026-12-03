import { describe, expect, it } from 'vitest'
import { featureKey, isPluginId, toolNameFor } from '../../src/shared/plugin-api'

describe('isPluginId', () => {
  it('accepts lowercase ids that start with a letter', () => {
    expect(isPluginId('fake')).toBe(true)
    expect(isPluginId('a1')).toBe(true)
  })

  it('rejects uppercase, too short, hyphenated, digit-first and too long ids', () => {
    expect(isPluginId('Fake')).toBe(false)
    expect(isPluginId('a')).toBe(false)
    expect(isPluginId('a-b')).toBe(false)
    expect(isPluginId('1a')).toBe(false)
    expect(isPluginId('a'.repeat(32))).toBe(false)
  })

  it('accepts the longest allowed id (31 characters)', () => {
    expect(isPluginId('a'.repeat(31))).toBe(true)
  })
})

describe('name helpers', () => {
  it('prefixes tool names with the plugin id', () => {
    expect(toolNameFor('fake', 'echo')).toBe('fake_echo')
  })

  it('joins feature keys with a dot', () => {
    expect(featureKey('fake', 'x')).toBe('fake.x')
  })
})
