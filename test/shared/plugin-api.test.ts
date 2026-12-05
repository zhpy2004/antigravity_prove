import { describe, expect, it } from 'vitest'
import {
  AGY_TOOL_NAME_MAX,
  agyToolName,
  featureKey,
  isPluginId,
  pluginProblem,
  toolNameFor
} from '../../src/shared/plugin-api'

describe('agy tool names', () => {
  it('is what agy calls a plugin tool: mcp_agyhost_<pluginId>_<tool>', () => {
    expect(agyToolName('fake', 'note')).toBe('mcp_agyhost_fake_note')
    expect(AGY_TOOL_NAME_MAX).toBe(64)
  })
})

describe('pluginProblem', () => {
  const plugin = (id: string, ...tools: string[]) => ({
    manifest: { id },
    features: [{ tools: tools.map((name) => ({ name })) }]
  })

  it('is null for a valid plugin', () => {
    expect(pluginProblem(plugin('fake', 'note'))).toBeNull()
    expect(pluginProblem({ manifest: { id: 'fake' } })).toBeNull()
  })

  it('accepts a tool name that makes exactly 64 characters', () => {
    // 12 (mcp_agyhost_) + 31 (id) + 1 (_) + 20 = 64
    const id = 'a'.repeat(31)
    expect(agyToolName(id, 't'.repeat(20))).toHaveLength(64)
    expect(pluginProblem(plugin(id, 't'.repeat(20)))).toBeNull()
  })

  it('names the tool, its agy name, its length and how long it may be when it is too long', () => {
    const id = 'a'.repeat(31)
    const msg = pluginProblem(plugin(id, 'ok', 't'.repeat(21)))
    expect(msg).toContain(`mcp_agyhost_${id}_${'t'.repeat(21)}`)
    expect(msg).toContain('65')
    expect(msg).toContain('64')
    // The tool name itself may be at most 20 characters with this id.
    expect(msg).toContain('20')
  })

  it('reports a plugin id that does not fit the rules (at most 31 characters)', () => {
    expect(pluginProblem(plugin('a'.repeat(32), 'x'))).toMatch(/plugin id/i)
    expect(pluginProblem(plugin('a'.repeat(32), 'x'))).toContain('31')
    expect(pluginProblem(plugin('Bad-Id', 'x'))).toMatch(/plugin id/i)
  })

  it('checks tools in every feature', () => {
    const p = {
      manifest: { id: 'fake' },
      features: [{ tools: [{ name: 'a' }] }, { tools: [{ name: 'x'.repeat(60) }] }]
    }
    expect(pluginProblem(p)).toContain('x'.repeat(60))
  })
})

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
