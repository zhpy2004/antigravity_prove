import { resolve } from 'path'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { pluginAliases } from './src/shared/plugin-build.ts'

const plugins = pluginAliases(process.env, import.meta.dirname)
// Globs treat backslash as an escape, so build them from a forward-slash form of the directory.
const privateDir = plugins.dir?.replaceAll('\\', '/')

export default defineConfig({
  resolve: {
    alias: {
      '@renderer': resolve('src/renderer/src'),
      '@plugins/main': plugins.main,
      '@plugins/renderer': plugins.renderer
    }
  },
  test: {
    globals: true,
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          environment: 'node',
          include: ['test/shared/**/*.test.ts', 'test/main/**/*.test.ts']
        }
      },
      {
        extends: true,
        plugins: [react()],
        test: {
          name: 'renderer',
          environment: 'jsdom',
          include: ['test/renderer/**/*.test.{ts,tsx}'],
          setupFiles: ['test/renderer/setup.ts']
        }
      },
      // Tests that live inside the external plugin directory (only when AGY_PRIVATE_PLUGINS is set).
      ...(privateDir
        ? [
            {
              extends: true as const,
              test: {
                name: 'private-node',
                environment: 'node' as const,
                include: [
                  `${privateDir}/test/main/**/*.test.ts`,
                  `${privateDir}/test/shared/**/*.test.ts`
                ]
              }
            },
            {
              extends: true as const,
              plugins: [react()],
              test: {
                name: 'private-renderer',
                environment: 'jsdom' as const,
                include: [`${privateDir}/test/renderer/**/*.test.{ts,tsx}`],
                setupFiles: ['test/renderer/setup.ts']
              }
            }
          ]
        : [])
    ]
  }
})
