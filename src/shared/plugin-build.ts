// Build-time wiring for the optional external plugin directory.
// Plain string handling only: no `path` import, because the web tsconfig also covers src/shared.

export interface PluginAliases {
  main: string
  renderer: string
  dir: string | null
}

function stripTrailingSep(p: string): string {
  return p.replace(/[\\/]+$/, '')
}

function isAbsolute(p: string): boolean {
  return /^[a-zA-Z]:/.test(p) || p.startsWith('/') || p.startsWith('\\')
}

/**
 * Where `@plugins/main` and `@plugins/renderer` should point.
 * With `AGY_PRIVATE_PLUGINS` set they resolve into that directory; otherwise to the empty in-repo registries.
 */
export function pluginAliases(
  env: Record<string, string | undefined>,
  root: string
): PluginAliases {
  const base = stripTrailingSep(root)
  const raw = env.AGY_PRIVATE_PLUGINS
  if (!raw) {
    return {
      main: `${base}/src/main/plugins/registry.ts`,
      renderer: `${base}/src/renderer/src/plugins/registry.ts`,
      dir: null
    }
  }
  const trimmed = stripTrailingSep(raw)
  const dir = isAbsolute(trimmed) ? trimmed : `${base}/${trimmed}`
  return { main: `${dir}/registry.main.ts`, renderer: `${dir}/registry.renderer.ts`, dir }
}
