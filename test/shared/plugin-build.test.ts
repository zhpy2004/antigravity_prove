import { describe, expect, it } from 'vitest'
import { pluginAliases } from '../../src/shared/plugin-build'

describe('pluginAliases', () => {
  const root = 'E:/repo'

  it('points at the in-repo empty registries when the variable is unset', () => {
    expect(pluginAliases({}, root)).toEqual({
      main: 'E:/repo/src/main/plugins/registry.ts',
      renderer: 'E:/repo/src/renderer/src/plugins/registry.ts',
      dir: null
    })
  })

  it('treats an empty string like unset', () => {
    expect(pluginAliases({ AGY_PRIVATE_PLUGINS: '' }, root).dir).toBeNull()
  })

  it('uses an absolute directory as given, minus the trailing separator', () => {
    expect(pluginAliases({ AGY_PRIVATE_PLUGINS: 'E:\\priv\\' }, root)).toEqual({
      main: 'E:\\priv/registry.main.ts',
      renderer: 'E:\\priv/registry.renderer.ts',
      dir: 'E:\\priv'
    })
  })

  it('treats a leading slash as absolute', () => {
    expect(pluginAliases({ AGY_PRIVATE_PLUGINS: '/opt/priv/' }, root).dir).toBe('/opt/priv')
  })

  it('resolves a relative directory against the root', () => {
    expect(pluginAliases({ AGY_PRIVATE_PLUGINS: 'private-plugins' }, root)).toEqual({
      main: 'E:/repo/private-plugins/registry.main.ts',
      renderer: 'E:/repo/private-plugins/registry.renderer.ts',
      dir: 'E:/repo/private-plugins'
    })
  })

  it('strips a trailing separator from the root too', () => {
    expect(pluginAliases({}, 'E:/repo/').main).toBe('E:/repo/src/main/plugins/registry.ts')
  })
})
